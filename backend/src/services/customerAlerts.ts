import type { NotificationPreferences, PriceDrop } from '@shopsphere/shared';
import type mongoose from 'mongoose';
import CampaignProduct from '../models/CampaignProduct.ts';
import Cart from '../models/Cart.ts';
import Product, { DEFAULT_LOW_STOCK, ORDERABLE } from '../models/Product.js';
import User from '../models/User.js';
import Wishlist from '../models/Wishlist.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { priceDropNotice, savedLowStockNotice, type Notice } from '../views/notifications/index.ts';
import { campaignFor, currentPrices, liveCampaignLines, type LiveLine } from './campaignPricing.ts';
import { queueEmail } from './emailService.ts';
import { preferencesOf } from './notificationPreferences.ts';
import { notifyMany } from './notifications.ts';

// Tells customers when something in their cart or wishlist gets cheaper or runs low (docs/CUSTOMER_ALERTS.md).
//
//   checkCustomerAlerts()     compares a product's price and stock with what is remembered of it, and tells the
//                             customers who saved it. Called through productsChanged() (services/productEvents.ts)
//   sweepCustomerAlerts()     finds what nobody reported: a flash sale that started by the clock, a change made in
//                             the database, a crash in between
//   baselineCustomerAlerts()  at start: products from before this feature get their memory, without an alert
//
// The memory is `customerAlert` on the product. It is replaced only if nobody changed it, the price or the stock
// since it was read (`v`), so of many changes at the same moment each event is found once. `priceDue` / `lowDue`
// stay set until everyone was told, and the round in the keys keeps a second try from telling anybody twice.

type Id = mongoose.Types.ObjectId;

/** `customerAlert` on a product (models/Product.js). */
interface Memory {
  v: number;
  /** What customers paid when it was last looked at, flash sales included. */
  price: number;
  /** The product's own price at that moment, to find changes nobody reported. */
  base: number;
  /** The entry of the flash sale that made the price. */
  campaign?: string | null;
  round: number;
  priceDue: boolean;
  droppedFrom?: number | null;
  droppedAt?: Date | null;
  low: boolean;
  lowRound: number;
  lowDue: boolean;
}

interface Doc {
  _id: Id;
  title: string;
  image?: string;
  seller?: Id;
  price: number;
  stock: number;
  lowStockThreshold?: number | null;
  customerAlert?: Memory;
}

const FIELDS = 'title image seller price stock lowStockThreshold +customerAlert';

const limitOf = (p: Pick<Doc, 'lowStockThreshold'>) => p.lowStockThreshold ?? DEFAULT_LOW_STOCK;
/** Something is left, but not more than the product's low-stock limit. */
export const runsLow = (p: Pick<Doc, 'stock' | 'lowStockThreshold'>) => p.stock > 0 && p.stock <= limitOf(p);

const percentOff = (from: number, to: number) => Math.round(((from - to) / from) * 10_000) / 100;

// ---------- What changed ----------

/** The memory after a look at the product, or null when there is nothing new to remember. */
const look = (p: Doc, line: LiveLine | undefined): Memory | null => {
  const sale = campaignFor(line, p);
  const now = { price: sale?.price ?? p.price, base: p.price, campaign: sale ? line!.campaignProductId : null };
  const low = p.stock <= limitOf(p);
  const before = p.customerAlert;
  if (!before) return { v: 1, ...now, round: 0, priceDue: false, low, lowRound: 0, lowDue: false };

  const next: Memory = { ...before };
  // Sold out: nobody can use a lower price. It is compared once the product can be bought again.
  if (p.stock > 0) {
    Object.assign(next, now);
    if (now.price < before.price) {
      // Still being told about an earlier drop: one alert, from the price before both.
      if (!before.priceDue) next.droppedFrom = before.price;
      next.droppedAt = new Date();
      next.round += 1;
      next.priceDue = true;
    }
  }
  if (low && !before.low) {
    next.low = true;
    next.lowRound += 1;
    next.lowDue = p.stock > 0;
  } else if (!low && before.low) {
    next.low = false;
    next.lowDue = false;
  }
  const same =
    (['price', 'base', 'round', 'low', 'lowRound', 'lowDue'] as const).every((k) => next[k] === before[k]) &&
    (next.campaign ?? null) === (before.campaign ?? null);
  return same ? null : { ...next, v: before.v + 1 };
};

const TRIES = 8;

/** Saves what is new about one product. Returns whether somebody has to be told. */
const remember = async (id: Id | string) => {
  for (let i = 0; i < TRIES; i++) {
    const product = (await Product.findOne({ _id: id, ...ORDERABLE }).select(FIELDS).lean()) as unknown as Doc | null;
    if (!product) return false;
    const next = look(product, (await liveCampaignLines([product._id])).get(String(product._id)));
    if (!next) return false;
    const { modifiedCount } = await Product.updateOne(
      // null also matches a product that has no memory yet.
      { _id: product._id, price: product.price, stock: product.stock, 'customerAlert.v': product.customerAlert?.v ?? null },
      { $set: { customerAlert: next } },
      { timestamps: false },
    );
    if (modifiedCount) return next.priceDue || next.lowDue;
    // Somebody was faster: look again.
  }
  return false; // the sweep looks again
};

// ---------- Who saved it ----------

type SavedIn = 'cart' | 'wishlist';

const PAGE = 300;

/** The accounts that have a product in their wishlist or cart, each once, in pages. In both: 'wishlist'. */
async function* saversOf(productId: Id): AsyncGenerator<{ userIds: string[]; savedIn: SavedIn }> {
  const seen = new Set<string>();
  const places: [mongoose.Model<unknown>, SavedIn][] = [
    [Wishlist as unknown as mongoose.Model<unknown>, 'wishlist'],
    [Cart as unknown as mongoose.Model<unknown>, 'cart'],
  ];
  for (const [model, savedIn] of places) {
    let after: Id | null = null;
    for (;;) {
      const lists = (await model
        .find({ 'items.productId': productId, ...(after && { _id: { $gt: after } }) } as Record<string, unknown>)
        .sort({ _id: 1 })
        .limit(PAGE)
        .select('userId')
        .lean()) as unknown as { _id: Id; userId: Id }[];
      if (!lists.length) break;
      const userIds = lists.map((l) => String(l.userId)).filter((id) => !seen.has(id));
      userIds.forEach((id) => seen.add(id));
      if (userIds.length) yield { userIds, savedIn };
      after = lists[lists.length - 1]._id;
    }
  }
}

/** Accounts that can shop. A closed, blocked or deleted one is told nothing; nor are admins, who don't. */
const SHOPPERS = { role: { $in: ['customer', 'seller'] }, isActive: { $ne: false }, deletedAt: null, deletionScheduledAt: null };

// ---------- Telling them ----------

/** CUSTOMER_ALERT_EMAILS=off: only the notifications on the site. */
const emailsOn = () => process.env.CUSTOMER_ALERT_EMAILS !== 'off';
/** Emails saved at the same time. */
const AT_ONCE = 20;

interface Person {
  _id: Id;
  name: string;
  email: string;
  notificationPreferences?: Partial<NotificationPreferences>;
}

/** Tells everyone who saved the product, the way each wants it. false: not everything was saved, try again later. */
const tellSavers = async (
  product: Doc,
  about: 'priceDrop' | 'lowStock',
  key: string,
  notice: Notice,
  email: (person: Person, savedIn: SavedIn) => Promise<boolean>,
) => {
  let ok = true;
  for await (const { userIds, savedIn } of saversOf(product._id)) {
    const people = (await User.find({ _id: { $in: userIds }, ...SHOPPERS })
      .select('name email +notificationPreferences')
      .lean()) as unknown as Person[];
    const wanting = people
      // Sellers shop with the same account. News about their own products reaches them in Seller Center.
      .filter((p) => String(p._id) !== String(product.seller ?? ''))
      .map((person) => ({ person, wants: preferencesOf(person.notificationPreferences) }))
      .filter(({ wants }) => wants[about]);
    const inApp = await notifyMany(wanting.filter(({ wants }) => wants.inApp).map(({ person }) => person._id), key, notice);
    if (!inApp.ok) ok = false;
    const toMail = emailsOn() ? wanting.filter(({ wants }) => wants.email) : [];
    for (let i = 0; i < toMail.length; i += AT_ONCE) {
      const saved = await Promise.all(toMail.slice(i, i + AT_ONCE).map(({ person }) => email(person, savedIn)));
      if (!saved.every(Boolean)) ok = false;
    }
  }
  return ok;
};

/** Told, or no news any more. Only this one: a newer event of the product stays due. */
const done = (id: Id, due: 'priceDue' | 'lowDue', round: 'round' | 'lowRound', value: number) =>
  Product.updateOne(
    { _id: id, [`customerAlert.${round}`]: value, [`customerAlert.${due}`]: true },
    { $set: { [`customerAlert.${due}`]: false }, $inc: { 'customerAlert.v': 1 } },
    { timestamps: false },
  );

const tell = async (id: Id | string) => {
  const product = (await Product.findOne({ _id: id, $or: [{ 'customerAlert.priceDue': true }, { 'customerAlert.lowDue': true }] })
    .select(FIELDS)
    .lean()) as unknown as Doc | null;
  if (!product?.customerAlert) return;
  const memory = product.customerAlert;
  const productId = String(product._id);
  // Taken off sale or sold out since: nothing to tell.
  const forSale = product.stock > 0 && Boolean(await Product.exists({ _id: product._id, ...ORDERABLE }));
  const about = { productId, title: product.title, image: product.image ?? '' };
  const toPerson = (person: Person, savedIn: SavedIn) => ({ name: person.name, userId: String(person._id), savedIn, ...about });

  if (memory.priceDue) {
    // What it costs now, which may differ from the moment it was noticed (raised again, sale stock gone).
    const { price, campaign } = (await currentPrices([product])).get(productId)!;
    const from = memory.droppedFrom ?? price;
    let ok = true;
    if (forSale && price < from) {
      // A flash sale announces each of its prices once, also when it is paused and resumed.
      const key = `price-drop:${productId}:${campaign && memory.campaign ? `${memory.campaign}:${price}` : memory.round}`;
      const drop = { previousPrice: from, currentPrice: price, discountPercentage: percentOff(from, price) };
      ok = await tellSavers(product, 'priceDrop', key, priceDropNotice({ ...about, ...drop }), (person, savedIn) =>
        queueEmail({
          key: `${key}:${person._id}`,
          to: person.email,
          user: person._id,
          template: 'priceDrop',
          data: { ...toPerson(person, savedIn), ...drop },
          bulk: true,
        }),
      );
    }
    if (ok) await done(product._id, 'priceDue', 'round', memory.round);
  }

  if (memory.lowDue) {
    let ok = true;
    if (forSale && runsLow(product)) {
      const key = `saved-low-stock:${productId}:${memory.lowRound}`;
      ok = await tellSavers(product, 'lowStock', key, savedLowStockNotice({ ...about, stock: product.stock }), (person, savedIn) =>
        queueEmail({
          key: `${key}:${person._id}`,
          to: person.email,
          user: person._id,
          template: 'savedLowStock',
          data: { ...toPerson(person, savedIn), stock: product.stock },
          bulk: true,
        }),
      );
    }
    if (ok) await done(product._id, 'lowDue', 'lowRound', memory.lowRound);
  }
};

/** The price or stock of these products may have changed. Never throws. */
export const checkCustomerAlerts = async (productIds: readonly (Id | string)[]) => {
  for (const id of new Set(productIds.map(String))) {
    try {
      if (await remember(id)) await tell(id);
    } catch (err) {
      console.error(`[alerts] customers who saved product ${id} not told yet:`, (err as Error).message);
    }
  }
};

// ---------- Nothing is missed ----------

const SWEEP_MAX = 500;
const FULL_SWEEP_MS = 5 * 60_000;
let fullSweepAt = 0;

const inRunningSales = (now: Date) => CampaignProduct.distinct('product', { live: true, startAt: { $lte: now }, endAt: { $gt: now } });

/** Flash sales start and end by the clock: products whose price they changed since the last look. */
const changedBySales = async (now: Date) => {
  const [running, remembered] = await Promise.all([
    inRunningSales(now),
    Product.find({ 'customerAlert.campaign': { $type: 'string' } }).select('_id').lean(),
  ]);
  const ids = [...new Set([...running, ...remembered.map((p) => p._id)].map(String))];
  const changed: string[] = [];
  for (let i = 0; i < ids.length; i += SWEEP_MAX) {
    const some = ids.slice(i, i + SWEEP_MAX);
    const [products, lines] = await Promise.all([
      Product.find({ _id: { $in: some }, ...ORDERABLE }).select(FIELDS).lean() as unknown as Promise<Doc[]>,
      liveCampaignLines(some, now),
    ]);
    changed.push(...products.filter((p) => look(p, lines.get(String(p._id)))).map((p) => String(p._id)));
  }
  return changed;
};

const STOCK = { $ifNull: ['$stock', 0] };
const LOW = { $lte: [STOCK, { $ifNull: ['$lowStockThreshold', DEFAULT_LOW_STOCK] }] };
/** The price or the stock isn't what is remembered. */
const UNSEEN = {
  ...ORDERABLE,
  'customerAlert.v': { $exists: true },
  $expr: { $or: [{ $ne: [LOW, '$customerAlert.low'] }, { $and: [{ $gt: [STOCK, 0] }, { $ne: ['$price', '$customerAlert.base'] }] }] },
};

/**
 * Whatever checkCustomerAlerts() wasn't told or couldn't finish. Sales and unfinished alerts every time; looking
 * through all products only every five minutes (`full`: now).
 */
export const sweepCustomerAlerts = async ({ full = false } = {}) => {
  const everything = full || Date.now() - fullSweepAt >= FULL_SWEEP_MS;
  if (everything) fullSweepAt = Date.now();
  const dueBy = (field: 'priceDue' | 'lowDue') => Product.find({ [`customerAlert.${field}`]: true }).select('_id').limit(SWEEP_MAX).lean();
  const [price, low, sales, unseen] = await Promise.all([
    dueBy('priceDue'),
    dueBy('lowDue'),
    changedBySales(new Date()),
    everything ? Product.find(UNSEEN).select('_id').limit(SWEEP_MAX).lean() : [],
  ]);
  await checkCustomerAlerts([...sales, ...unseen.map((p) => String(p._id))]);
  for (const id of new Set([...price, ...low].map((p) => String(p._id)))) {
    await tell(id).catch((err: Error) => console.error(`[alerts] customers who saved product ${id} not told yet:`, err.message));
  }
};

/** For the server's timer. Never throws. */
export const sweepCustomerAlertsQuietly = () => sweepCustomerAlerts().catch((err: Error) => console.error('[alerts] not swept:', err.message));

/**
 * Products saved before this feature have no memory. They get it here without an alert: their price isn't news.
 * Those in a running flash sale first, with the price customers pay.
 */
export const baselineCustomerAlerts = async () => {
  const missing = { 'customerAlert.v': { $exists: false } };
  const onSale = await inRunningSales(new Date());
  const first = onSale.length ? await Product.find({ _id: { $in: onSale }, ...missing }).select('_id').lean() : [];
  for (const { _id } of first) await remember(_id as Id);
  const { modifiedCount } = await Product.updateMany(
    missing,
    [{ $set: { customerAlert: { v: 1, price: '$price', base: '$price', campaign: null, round: 0, priceDue: false, low: LOW, lowRound: 0, lowDue: false } } }],
    { updatePipeline: true, timestamps: false },
  );
  return modifiedCount;
};

// ---------- For the cart and the wishlist ----------

const SHOWN_FOR_MS = 30 * 24 * 60 * 60_000;

/**
 * "Price dropped": the last drop of a product, while it still costs less than before it, for a month. `since`:
 * only a drop after the customer saved it. The product must be loaded with select('+customerAlert').
 */
export const priceDropOf = (product: unknown, priceNow: number, since?: Date): BeforeJson<PriceDrop> | null => {
  const { droppedFrom, droppedAt } = (product as { customerAlert?: Memory }).customerAlert ?? {};
  if (!droppedFrom || !droppedAt || priceNow >= droppedFrom) return null;
  if (Date.now() - droppedAt.getTime() > SHOWN_FOR_MS || (since && droppedAt < since)) return null;
  return { previousPrice: droppedFrom, discountPercentage: percentOff(droppedFrom, priceNow), at: droppedAt };
};
