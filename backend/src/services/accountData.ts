import mongoose from 'mongoose';
import type { DataExportFormat, NotificationPreferences, UserRole } from '@shopsphere/shared';
import AccountDeletion from '../models/AccountDeletion.ts';
import Cart from '../models/Cart.ts';
import ContactInquiry from '../models/ContactInquiry.ts';
import Conversation from '../models/Conversation.ts';
import Coupon from '../models/Coupon.ts';
import CouponUsage from '../models/CouponUsage.ts';
import Message from '../models/Message.ts';
import Notification from '../models/Notification.ts';
import Order from '../models/Order.ts';
import PolicyAcceptance from '../models/PolicyAcceptance.ts';
import Product from '../models/Product.js';
import ProductInteraction from '../models/ProductInteraction.ts';
import RecentSearch from '../models/RecentSearch.ts';
import ProductQuestion from '../models/ProductQuestion.ts';
import Referral from '../models/Referral.ts';
import Review from '../models/Review.ts';
import StoreFollow from '../models/StoreFollow.ts';
import Subscriber from '../models/Subscriber.js';
import User from '../models/User.js';
import UserDevice from '../models/UserDevice.ts';
import StockNotification from '../models/StockNotification.ts';
import UserGuideProgress from '../models/UserGuideProgress.ts';
import UserOnboarding from '../models/UserOnboarding.ts';
import PushDevice from '../models/PushDevice.ts';
import Wishlist from '../models/Wishlist.ts';
import { readPreferences } from './notificationPreferences.ts';
import { toCsv, type CsvValue } from '../utils/csv.ts';
import { describeDevice } from '../utils/userAgent.ts';
import { createZip, type ZipEntry } from '../utils/zip.ts';

// Everything ShopSphere keeps about one account, gathered for its owner's download (services/
// dataExports.ts, docs/ACCOUNT_DATA.md).
//
// Only what is really stored, and only what belongs to this account: every query is by the account id,
// which comes from the signed-in session. Never in it: the password (only its hash is stored, and not
// even that is exported), sign-in tokens, session or device secrets, codes, or anything of other accounts
// beyond what the owner already sees (a shop's name in their order, a seller's reply in their chat).

export const EXPORT_FORMAT_VERSION = '1.0';
/** Long lists are cut here, so one export stays a reasonable size. Said in the export when it happens. */
const MAX_ROWS = 5000;

type Id = mongoose.Types.ObjectId;
type Doc = Record<string, unknown> & { _id: Id };

const PAYMENT_LABELS: Record<string, string> = { cod: 'Cash on delivery' };

/** What the export says it doesn't hold, and why. Each line is true of this shop. */
const NOT_INCLUDED = [
  'Your password: it is stored only as a one-way hash, which is never exported.',
  'Sign-in tokens, session and device secrets, and verification codes.',
  'Card numbers or other payment credentials: ShopSphere takes cash on delivery and stores none.',
  'Your shopping cart: it is kept in your browser only, not on our servers.',
  'Your cookie choices: they are stored in your browser with a random id that isn’t linked to your account.',
  'Recently viewed products: ShopSphere doesn’t store these.',
  'Billing addresses: ShopSphere has delivery addresses only.',
];

const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : null);
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

export interface AccountData {
  exportInfo: {
    formatVersion: string;
    generatedAt: string;
    format: DataExportFormat;
    accountId: string;
    notIncluded: string[];
    /** Lists that were cut at MAX_ROWS. */
    truncated: string[];
  };
  personalInformation: Record<string, unknown>;
  addresses: Record<string, unknown>[];
  orders: Record<string, unknown>[];
  payments: Record<string, unknown>[];
  shoppingActivity: {
    wishlist: Record<string, unknown>[];
    cart: Record<string, unknown>[];
    recentSearches: Record<string, unknown>[];
    followedStores: Record<string, unknown>[];
    /** Products the person asked to be emailed about when they are back in stock. */
    stockNotifications: Record<string, unknown>[];
    /** Products viewed or put in the cart, for the For You shelf (only kept with analytics consent). */
    browsingHistory: Record<string, unknown>[];
  };
  reviews: Record<string, unknown>[];
  /** Product questions the person asked, with the answers. */
  productQuestions: Record<string, unknown>[];
  notifications: Record<string, unknown>[];
  messages: Record<string, unknown>[];
  /** Sent through the contact form while signed in. */
  contactInquiries: Record<string, unknown>[];
  coupons: Record<string, unknown>[];
  /** Friends they invited, and how it went. */
  referrals: Record<string, unknown>[];
  security: { twoFactorEnabled: boolean; signInMethods: string[]; devices: Record<string, unknown>[] };
  privacy: { notificationPreferences: NotificationPreferences; newsletter: { subscribed: boolean; since: string | null }; closureRequests: Record<string, unknown>[]; guides: Record<string, unknown>[]; siteTour: Record<string, unknown>[]; pushDevices: Record<string, unknown>[]; acceptedPolicies: Record<string, unknown>[] };
  shop?: { profile: Record<string, unknown>; products: Record<string, unknown>[] };
}

/** Gathers the data. null when there is no such account (or it was deleted). */
export const collectAccountData = async (userId: string | Id, format: DataExportFormat, now = new Date()): Promise<AccountData | null> => {
  const id = new mongoose.Types.ObjectId(String(userId));
  const user = (await User.findOne({ _id: id, deletedAt: null }).select('+password +googleId').lean()) as unknown as Doc | null;
  if (!user) return null;
  const truncated: string[] = [];
  const capped = <T>(name: string, rows: T[]) => {
    if (rows.length > MAX_ROWS) {
      truncated.push(name);
      return rows.slice(0, MAX_ROWS);
    }
    return rows;
  };

  const [orders, wishlist, searches, follows, reviews, notifications, coupons, usages, devices, subscriber, closures, interactions, questions, stockRequests, cart, referrals, guides, onboarding, pushDevices, inquiries, acceptances] = await Promise.all([
    Order.find({ user: id }).sort({ createdAt: -1 }).limit(MAX_ROWS + 1).lean() as unknown as Promise<Doc[]>,
    Wishlist.findOne({ userId: id }).lean() as unknown as Promise<{ items: { productId: Id; addedAt: Date }[] } | null>,
    RecentSearch.find({ userId: id }).sort({ searchedAt: -1 }).lean() as unknown as Promise<Doc[]>,
    StoreFollow.find({ user: id }).sort({ createdAt: -1 }).lean() as unknown as Promise<Doc[]>,
    Review.find({ user: id }).sort({ createdAt: -1 }).lean() as unknown as Promise<Doc[]>,
    Notification.find({ user: id, deletedAt: null }).sort({ createdAt: -1 }).limit(MAX_ROWS + 1).lean() as unknown as Promise<Doc[]>,
    Coupon.find({ user: id }).lean() as unknown as Promise<Doc[]>,
    CouponUsage.find({ user: id }).lean() as unknown as Promise<Doc[]>,
    UserDevice.find({ user: id }).sort({ lastSeenAt: -1 }).lean() as unknown as Promise<Doc[]>,
    Subscriber.findOne({ email: user.email } as Record<string, unknown>).lean() as unknown as Promise<Doc | null>,
    AccountDeletion.find({ user: id }).sort({ requestedAt: -1 }).lean() as unknown as Promise<Doc[]>,
    ProductInteraction.find({ user: id }).sort({ at: -1 }).limit(MAX_ROWS + 1).lean() as unknown as Promise<Doc[]>,
    ProductQuestion.find({ customer: id }).sort({ createdAt: -1 }).limit(MAX_ROWS + 1).lean() as unknown as Promise<Doc[]>,
    StockNotification.find({ user: id }).sort({ createdAt: -1 }).limit(MAX_ROWS + 1).lean() as unknown as Promise<Doc[]>,
    Cart.findOne({ userId: id }).lean() as unknown as Promise<{ items: { productId: Id; quantity: number; addedAt: Date }[] } | null>,
    Referral.find({ referrerId: id }).sort({ createdAt: -1 }).limit(MAX_ROWS + 1).lean() as unknown as Promise<Doc[]>,
    UserGuideProgress.find({ userId: id }).lean() as unknown as Promise<Doc[]>,
    UserOnboarding.find({ userId: id }).lean() as unknown as Promise<Doc[]>,
    PushDevice.find({ userId: id }).sort({ lastUsedAt: -1 }).lean() as unknown as Promise<Doc[]>,
    // Without the admins' notes: only what the person wrote.
    ContactInquiry.find({ user: id }).sort({ createdAt: -1 }).limit(MAX_ROWS + 1).select('-notes -history').lean() as unknown as Promise<Doc[]>,
    PolicyAcceptance.find({ userId: id }).sort({ acceptedAt: -1 }).lean() as unknown as Promise<Doc[]>,
  ]);

  // Names of the products and shops mentioned, read once.
  const productIds = [...new Set([...(wishlist?.items ?? []).map((i) => String(i.productId)), ...(cart?.items ?? []).map((i) => String(i.productId)), ...interactions.map((i) => String(i.product))])];
  const sellerIds = [...new Set(follows.map((f) => String(f.seller)))];
  const [products, sellers, usedCoupons] = await Promise.all([
    Product.find({ _id: { $in: productIds } }).select('title price').lean() as unknown as Promise<Doc[]>,
    User.find({ _id: { $in: sellerIds } }).select('seller.shopName seller.slug').lean() as unknown as Promise<Doc[]>,
    Coupon.find({ _id: { $in: usages.map((u) => u.coupon) } }).select('code').lean() as unknown as Promise<Doc[]>,
  ]);
  const codeById = new Map(usedCoupons.map((c) => [String(c._id), str(c.code)]));
  const productById = new Map(products.map((p) => [String(p._id), p]));
  const shopById = new Map(sellers.map((s) => [String(s._id), (s.seller ?? {}) as { shopName?: string; slug?: string }]));

  const seller = user.seller as Record<string, unknown> | undefined;
  const role = str(user.role);

  const data: AccountData = {
    exportInfo: {
      formatVersion: EXPORT_FORMAT_VERSION,
      generatedAt: now.toISOString(),
      format,
      accountId: String(id),
      notIncluded: NOT_INCLUDED,
      truncated,
    },
    personalInformation: {
      userId: String(id),
      fullName: str(user.name),
      email: str(user.email),
      phone: str(user.phone),
      dateOfBirth: str(user.dateOfBirth),
      profilePhoto: str(user.avatar),
      accountType: role,
      emailVerified: user.isEmailVerified === true,
      emailVerifiedAt: iso(user.emailVerifiedAt),
      accountCreatedAt: iso(user.createdAt),
      lastUpdatedAt: iso(user.updatedAt),
      lastSignInAt: iso(user.lastLoginAt),
    },
    addresses: ((user.addresses as Doc[]) ?? []).map((a) => ({
      addressId: String(a._id),
      fullName: str(a.fullName),
      phone: str(a.phone),
      street: str(a.street),
      city: str(a.city),
      state: str(a.state),
      postalCode: str(a.postalCode),
      country: str(a.country),
      type: str(a.type),
      isDefault: a.isDefault === true,
      usedFor: 'delivery',
      createdAt: iso(a.createdAt),
    })),
    orders: capped('orders', orders).map(orderView),
    payments: capped('payments', orders).flatMap(paymentRows),
    shoppingActivity: {
      wishlist: (wishlist?.items ?? []).map((i) => {
        const p = productById.get(String(i.productId));
        return { productId: String(i.productId), product: p ? str(p.title) : '(no longer available)', price: p ? (p.price as number) : null, addedAt: iso(i.addedAt) };
      }),
      cart: (cart?.items ?? []).map((i) => ({
        productId: String(i.productId),
        product: str(productById.get(String(i.productId))?.title) || '(no longer available)',
        quantity: i.quantity,
        addedAt: iso(i.addedAt),
      })),
      recentSearches: searches.map((s) => ({ keyword: str(s.keyword), searchedAt: iso(s.searchedAt) })),
      followedStores: follows.map((f) => {
        const shop = shopById.get(String(f.seller));
        return { shopName: shop?.shopName ?? '(closed shop)', storeAddress: shop?.slug ? `/store/${shop.slug}` : '', followedAt: iso(f.createdAt) };
      }),
      stockNotifications: capped('stockNotifications', stockRequests).map((s) => ({
        productId: String(s.product),
        product: str(s.productTitle),
        email: str(s.email),
        status: str(s.status),
        askedAt: iso(s.createdAt),
        notifiedAt: iso(s.notifiedAt),
      })),
      browsingHistory: capped('browsingHistory', interactions).map((i) => {
        const p = productById.get(String(i.product));
        return { productId: String(i.product), product: p ? str(p.title) : '(no longer available)', action: i.type === 'cart' ? 'Added to cart' : 'Viewed', at: iso(i.at) };
      }),
    },
    reviews: reviews.map((r) => ({
      productId: String(r.product),
      product: str(r.productTitle),
      rating: r.rating as number,
      comment: str(r.comment),
      writtenAt: iso(r.createdAt),
      updatedAt: iso(r.updatedAt),
    })),
    productQuestions: capped('productQuestions', questions).map((q) => ({
      productId: String(q.product),
      product: str(q.productTitle),
      question: str(q.question),
      askedAt: iso(q.createdAt),
      status: str(q.status),
      answer: q.answerHidden ? '' : str(q.answer),
      answeredAt: q.answerHidden ? null : iso(q.answeredAt),
      hiddenByModerator: Boolean(q.hidden),
    })),
    notifications: capped('notifications', notifications).map((n) => ({
      type: str(n.type),
      category: str(n.category),
      title: str(n.title),
      message: str(n.message),
      orderNumber: str(n.orderNumber),
      receivedAt: iso(n.createdAt),
      readAt: iso(n.readAt),
    })),
    messages: await messagesOf(id, role, truncated),
    contactInquiries: capped('contactInquiries', inquiries).map((i) => ({ reference: str(i.reference), name: str(i.name), email: str(i.email), category: str(i.category), subject: str(i.subject), message: str(i.message), status: str(i.status), sentAt: iso(i.createdAt) })),
    coupons: [
      ...coupons.map((c) => ({
        code: str(c.code),
        kind: str(c.category),
        discount: c.type === 'percentage' ? `${c.value}%` : c.type === 'free_shipping' ? 'Free delivery' : `৳${c.value}`,
        expiresAt: iso(c.expiresAt),
        usedAt: iso(c.redeemedAt),
      })),
      ...usages.map((u) => ({ code: codeById.get(String(u.coupon)) ?? '', kind: 'promo', discount: `৳${u.discount}`, expiresAt: null, usedAt: iso(u.usedAt) })),
    ],
    referrals: capped('referrals', referrals).map((r) => ({
      // Only what they typed in themselves: how a friend came to a shared link is the friend's business.
      invitedEmail: r.invitationSentAt ? str(r.referredEmail) : '',
      status: str(r.referralStatus),
      invitedAt: iso(r.invitationSentAt),
      friendJoinedAt: iso(r.registeredAt),
      completedAt: iso(r.completedAt),
    })),
    security: {
      twoFactorEnabled: user.twoFactorEnabled === true,
      signInMethods: [...(user.password ? ['password'] : []), ...(user.googleId ? ['google'] : [])],
      devices: devices.map((d) => {
        const info = describeDevice(str(d.userAgent));
        return {
          browser: info.browser,
          operatingSystem: info.os,
          deviceType: info.type,
          ipAddress: str(d.ip),
          approximateLocation: str(d.location),
          firstSeenAt: iso(d.firstSeenAt),
          lastSeenAt: iso(d.lastSeenAt),
          status: d.revokedAt ? 'revoked' : 'trusted',
        };
      }),
    },
    privacy: {
      notificationPreferences: await readPreferences(String(id), user.role as UserRole),
      newsletter: { subscribed: Boolean(subscriber), since: iso(subscriber?.createdAt) },
      guides: guides.map((g) => ({ guide: str(g.guideType), completedSteps: g.completedSteps, tickedTasks: g.tickedTasks, completedAt: iso(g.completedAt) })),
      siteTour: onboarding.map((o) => ({ for: str(o.role), step: o.currentTourStep, started: o.tourStarted, completed: o.tourCompleted, skipped: o.skippedTour, since: iso(o.createdAt) })),
      // Where push notifications go. Not the token itself: it is only an address for Firebase.
      pushDevices: pushDevices.map((d) => ({ device: str(d.deviceName), platform: str(d.platform), active: d.isActive === true, since: iso(d.createdAt), lastUsedAt: iso(d.lastUsedAt) })),
      acceptedPolicies: acceptances.map((a) => ({ policy: str(a.policySlug), version: a.policyVersion as number, acceptedAt: iso(a.acceptedAt), context: str(a.acceptanceContext) })),
      closureRequests: closures.map((c) => ({
        status: str(c.status),
        requestedAt: iso(c.requestedAt),
        scheduledDeletionAt: iso(c.scheduledAt),
        cancelledAt: iso(c.cancelledAt),
      })),
    },
  };

  if (role === 'seller' && seller) {
    const own = (await Product.find({ seller: id }).sort({ createdAt: -1 }).limit(MAX_ROWS + 1).select('title sku price discount stock status createdAt').lean()) as unknown as Doc[];
    data.shop = {
      profile: {
        shopName: str(seller.shopName),
        storeAddress: seller.slug ? `/store/${str(seller.slug)}` : '',
        category: str(seller.category),
        location: str(seller.location),
        contactEmail: str(seller.contactEmail),
        contactPhone: str(seller.contactPhone),
        businessType: str(seller.businessType),
        description: str(seller.description),
        status: str(seller.status),
        appliedAt: iso(seller.appliedAt),
        reviewedAt: iso(seller.reviewedAt),
      },
      products: capped('shop.products', own).map((p) => ({
        productId: String(p._id),
        title: str(p.title),
        sku: str(p.sku),
        price: p.price as number,
        discount: (p.discount as number) ?? 0,
        stock: (p.stock as number) ?? 0,
        status: str(p.status),
        createdAt: iso(p.createdAt),
      })),
    };
  }
  return data;
};

/** One order as its customer sees it. */
const orderView = (o: Doc) => {
  const items = (o.items as Doc[]) ?? [];
  const parts = (o.fulfillments as Doc[]) ?? [];
  const address = (o.shippingAddress ?? {}) as Record<string, unknown>;
  return {
    orderId: String(o._id),
    orderNumber: str(o.orderNumber),
    orderedAt: iso(o.createdAt),
    status: str(o.status),
    items: items.map((i) => ({
      productId: String(i.product),
      product: str(i.title),
      brand: str(i.brand),
      unitPrice: i.price as number,
      quantity: i.quantity as number,
      cancelledQuantity: (i.cancelledQuantity as number) ?? 0,
      shop: str(parts.find((p) => String(p.seller ?? '') === String(i.seller ?? ''))?.shopName) || 'ShopSphere',
    })),
    itemsTotal: o.itemsTotal as number,
    shippingFee: o.shippingFee as number,
    discount: (o.discount as number) ?? 0,
    couponCode: str(o.couponCode),
    cancelledAmount: (o.cancelledAmount as number) ?? 0,
    refundAmount: (o.refundAmount as number) ?? 0,
    total: o.total as number,
    paymentMethod: PAYMENT_LABELS[str(o.paymentMethod)] ?? str(o.paymentMethod),
    paymentStatus: str(o.paymentStatus),
    shippingAddress: {
      fullName: str(address.fullName),
      phone: str(address.phone),
      street: str(address.street),
      city: str(address.city),
      state: str(address.state),
      postalCode: str(address.postalCode),
      country: str(address.country),
    },
    noteForSellers: str(o.sellerNote),
    statusHistory: ((o.statusHistory as Doc[]) ?? []).map((e) => ({ status: str(e.status), at: iso(e.at) })),
    packages: parts.map((p) => {
      const shipment = (p.shipment ?? {}) as Record<string, unknown>;
      return {
        shop: str(p.shopName) || 'ShopSphere',
        status: str(p.status),
        courier: str(shipment.courier),
        trackingNumber: str(shipment.trackingNumber),
        estimatedDelivery: str(shipment.estimatedDelivery),
        deliveredAt: iso(((p.statusHistory as Doc[]) ?? []).find((e) => e.status === 'delivered')?.at),
      };
    }),
    cancellations: ((o.cancellations as Doc[]) ?? []).map((c) => {
      const refund = c.refund as Record<string, unknown> | undefined;
      return {
        at: iso(c.at),
        by: str(c.role),
        reason: str(c.reason),
        amount: c.amount as number,
        refundStatus: refund ? str(refund.status) : '',
        refundAmount: refund ? (refund.amount as number) : null,
      };
    }),
  };
};

/** The order's payment, and every refund of it. Only safe facts: there are no card details to leave out. */
const paymentRows = (o: Doc) => {
  const method = PAYMENT_LABELS[str(o.paymentMethod)] ?? str(o.paymentMethod);
  const rows: Record<string, unknown>[] = [
    {
      orderNumber: str(o.orderNumber),
      kind: 'payment',
      method,
      status: str(o.paymentStatus),
      amount: o.total as number,
      date: iso(o.paidAt) ?? iso(o.createdAt),
      reference: '',
    },
  ];
  for (const c of (o.cancellations as Doc[]) ?? []) {
    const refund = c.refund as Record<string, unknown> | undefined;
    if (!refund) continue;
    rows.push({
      orderNumber: str(o.orderNumber),
      kind: 'refund',
      method,
      status: str(refund.status),
      amount: refund.amount as number,
      date: iso(refund.updatedAt),
      // A note the admin wrote when giving the money back (e.g. a mobile banking transaction id).
      reference: str(refund.reference),
    });
  }
  return rows;
};

/** The account's conversations: its own messages and the replies it received. */
const messagesOf = async (id: Id, role: string, truncated: string[]) => {
  const conversations = (await Conversation.find({ participants: id }).select('customer seller').lean()) as unknown as Doc[];
  if (!conversations.length) return [];
  const others = conversations.map((c) => (String(c.customer) === String(id) ? c.seller : c.customer));
  const people = (await User.find({ _id: { $in: others } }).select('seller.shopName role').lean()) as unknown as Doc[];
  const labelOf = new Map(
    people.map((p) => [String(p._id), p.role === 'seller' && (p.seller as { shopName?: string })?.shopName ? `Shop: ${(p.seller as { shopName: string }).shopName}` : 'Customer']),
  );
  const conversationOf = new Map(conversations.map((c, i) => [String(c._id), labelOf.get(String(others[i])) ?? (role === 'seller' ? 'Customer' : 'Shop')]));
  const messages = (await Message.find({ conversation: { $in: conversations.map((c) => c._id) } })
    .sort({ createdAt: 1 })
    .limit(MAX_ROWS + 1)
    .select('conversation sender content type createdAt readAt attachments')
    .lean()) as unknown as Doc[];
  if (messages.length > MAX_ROWS) truncated.push('messages');
  return messages.slice(0, MAX_ROWS).map((m) => ({
    conversationWith: conversationOf.get(String(m.conversation)) ?? '',
    from: String(m.sender) === String(id) ? 'You' : (conversationOf.get(String(m.conversation)) ?? ''),
    message: str(m.content),
    type: str(m.type),
    attachments: ((m.attachments as Doc[]) ?? []).map((a) => str(a.url)).join(' '),
    sentAt: iso(m.createdAt),
    readAt: iso(m.readAt),
  }));
};

// ---------- Files ----------

type Row = Record<string, CsvValue>;
const columns = (keys: string[]) => keys.map((key) => ({ key, label: key }));
const flat = (rows: Record<string, unknown>[]) => rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'object' && v !== null && !(v instanceof Date) ? JSON.stringify(v) : (v as CsvValue)])) as Row);
const csvOf = (rows: Record<string, unknown>[], keys?: string[]) => {
  const flatRows = flat(rows);
  return toCsv(columns(keys ?? Object.keys(flatRows[0] ?? {})), flatRows);
};

/** One CSV per kind of data that can be a table. Empty kinds still get their header. */
export const csvFiles = (data: AccountData): ZipEntry[] => {
  const files: ZipEntry[] = [
    {
      name: 'personal_information.csv',
      data: toCsv<Record<string, CsvValue>>(columns(['field', 'value']), Object.entries(data.personalInformation).map(([field, value]) => ({ field, value: value as CsvValue }))),
    },
    { name: 'addresses.csv', data: csvOf(data.addresses, ['addressId', 'fullName', 'phone', 'street', 'city', 'state', 'postalCode', 'country', 'type', 'isDefault', 'usedFor', 'createdAt']) },
    {
      name: 'orders.csv',
      data: csvOf(
        data.orders.map(({ items: _i, statusHistory: _h, packages: _p, cancellations: _c, shippingAddress, ...o }) => ({
          ...o,
          shippingAddress: Object.values(shippingAddress as Record<string, string>).filter(Boolean).join(', '),
        })),
        ['orderId', 'orderNumber', 'orderedAt', 'status', 'itemsTotal', 'shippingFee', 'discount', 'couponCode', 'cancelledAmount', 'refundAmount', 'total', 'paymentMethod', 'paymentStatus', 'shippingAddress', 'noteForSellers'],
      ),
    },
    {
      name: 'order_items.csv',
      data: csvOf(
        data.orders.flatMap((o) => (o.items as Record<string, unknown>[]).map((i) => ({ orderNumber: o.orderNumber, ...i }))),
        ['orderNumber', 'productId', 'product', 'brand', 'unitPrice', 'quantity', 'cancelledQuantity', 'shop'],
      ),
    },
    { name: 'payments.csv', data: csvOf(data.payments, ['orderNumber', 'kind', 'method', 'status', 'amount', 'date', 'reference']) },
    { name: 'wishlist.csv', data: csvOf(data.shoppingActivity.wishlist, ['productId', 'product', 'price', 'addedAt']) },
    { name: 'cart.csv', data: csvOf(data.shoppingActivity.cart, ['productId', 'product', 'quantity', 'addedAt']) },
    { name: 'recent_searches.csv', data: csvOf(data.shoppingActivity.recentSearches, ['keyword', 'searchedAt']) },
    { name: 'browsing_history.csv', data: csvOf(data.shoppingActivity.browsingHistory, ['productId', 'product', 'action', 'at']) },
    { name: 'followed_stores.csv', data: csvOf(data.shoppingActivity.followedStores, ['shopName', 'storeAddress', 'followedAt']) },
    { name: 'stock_notifications.csv', data: csvOf(data.shoppingActivity.stockNotifications, ['productId', 'product', 'email', 'status', 'askedAt', 'notifiedAt']) },
    { name: 'reviews.csv', data: csvOf(data.reviews, ['productId', 'product', 'rating', 'comment', 'writtenAt', 'updatedAt']) },
    { name: 'product_questions.csv', data: csvOf(data.productQuestions, ['productId', 'product', 'question', 'askedAt', 'status', 'answer', 'answeredAt', 'hiddenByModerator']) },
    { name: 'notifications.csv', data: csvOf(data.notifications, ['type', 'category', 'title', 'message', 'orderNumber', 'receivedAt', 'readAt']) },
    { name: 'messages.csv', data: csvOf(data.messages, ['conversationWith', 'from', 'message', 'type', 'attachments', 'sentAt', 'readAt']) },
    { name: 'contact_inquiries.csv', data: csvOf(data.contactInquiries, ['reference', 'name', 'email', 'category', 'subject', 'message', 'status', 'sentAt']) },
    { name: 'accepted_policies.csv', data: csvOf(data.privacy.acceptedPolicies, ['policy', 'version', 'acceptedAt', 'context']) },
    { name: 'coupons.csv', data: csvOf(data.coupons, ['code', 'kind', 'discount', 'expiresAt', 'usedAt']) },
    { name: 'referrals.csv', data: csvOf(data.referrals, ['invitedEmail', 'status', 'invitedAt', 'friendJoinedAt', 'completedAt']) },
    { name: 'devices.csv', data: csvOf(data.security.devices, ['browser', 'operatingSystem', 'deviceType', 'ipAddress', 'approximateLocation', 'firstSeenAt', 'lastSeenAt', 'status']) },
  ];
  if (data.shop) files.push({ name: 'shop_products.csv', data: csvOf(data.shop.products, ['productId', 'title', 'sku', 'price', 'discount', 'stock', 'status', 'createdAt']) });
  return files;
};

const readme = (data: AccountData, withJson: boolean) =>
  [
    'Your ShopSphere account data',
    '',
    `Generated: ${data.exportInfo.generatedAt} (UTC)`,
    `Format version: ${data.exportInfo.formatVersion}`,
    '',
    withJson ? 'account-data.json holds everything, organised by section. The csv folder has the tables of it.' : 'Each CSV file is one kind of data. They open in Excel, Google Sheets or LibreOffice.',
    'Times are in UTC (ISO 8601). Amounts are in Bangladeshi taka.',
    ...(data.exportInfo.truncated.length ? ['', `Cut at ${MAX_ROWS} rows: ${data.exportInfo.truncated.join(', ')}. Contact support for the rest.`] : []),
    '',
    'Not in this export:',
    ...data.exportInfo.notIncluded.map((line) => `- ${line}`),
    '',
  ].join('\r\n');

/** The file to download, in the chosen format. */
export const buildExportFile = (data: AccountData, format: DataExportFormat, now = new Date()) => {
  const day = now.toISOString().slice(0, 10);
  const json = JSON.stringify(data, null, 2);
  if (format === 'json') return { data: Buffer.from(json, 'utf8'), name: `shopsphere-account-data-${day}.json`, contentType: 'application/json; charset=utf-8' };
  const csv = csvFiles(data);
  const entries: ZipEntry[] =
    format === 'csv'
      ? [{ name: 'README.txt', data: readme(data, false) }, ...csv]
      : [{ name: 'README.txt', data: readme(data, true) }, { name: 'account-data.json', data: json }, ...csv.map((f) => ({ ...f, name: `csv/${f.name}` }))];
  return { data: createZip(entries, now), name: `shopsphere-account-data-${format === 'csv' ? 'csv-' : ''}${day}.zip`, contentType: 'application/zip' };
};
