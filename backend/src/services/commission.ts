import type mongoose from 'mongoose';
import CommissionSettings, { COMMISSION_SETTINGS_ID } from '../models/CommissionSettings.ts';
import User from '../models/User.js';

// Platform commission (docs/SELLER_ANALYTICS.md). An admin sets the platform's rate and, where agreed, a shop's
// own rate. When an order is placed, each seller's part records the rate that applied at that moment, so later
// changes never rewrite what earlier orders cost. ShopSphere's own products pay none.

type Id = mongoose.Types.ObjectId;

const round2 = (n: number) => Math.round(n * 100) / 100;

export const platformCommission = async () => {
  const doc = (await CommissionSettings.findById(COMMISSION_SETTINGS_ID).lean()) as { platformRate: number; updatedAt?: Date } | null;
  return { rate: doc?.platformRate ?? 0, updatedAt: doc?.updatedAt ?? null };
};

export const setPlatformCommission = async (rate: number, by: string) =>
  CommissionSettings.findOneAndUpdate(
    { _id: COMMISSION_SETTINGS_ID },
    { $set: { platformRate: round2(rate), updatedBy: by } },
    { upsert: true, returnDocument: 'after' },
  ).lean();

export const sellersWithOwnRate = () => User.countDocuments({ role: 'seller', 'seller.commissionRate': { $type: 'number' } });

/** The rate each of these sellers' new order parts get, by seller id. */
export const commissionRatesFor = async (sellers: (Id | string | undefined | null)[]) => {
  const ids = [...new Set(sellers.filter(Boolean).map(String))];
  const rates = new Map<string, number>();
  if (!ids.length) return rates;
  const [{ rate }, users] = await Promise.all([
    platformCommission(),
    User.find({ _id: { $in: ids } }).select('seller.commissionRate').lean() as unknown as Promise<{ _id: Id; seller?: { commissionRate?: number | null } }[]>,
  ]);
  const own = new Map(users.map((u) => [String(u._id), u.seller?.commissionRate]));
  for (const id of ids) {
    const mine = own.get(id);
    rates.set(id, typeof mine === 'number' ? mine : rate);
  }
  return rates;
};

/** A shop's rate for new orders, and whether it is its own. */
export const sellerCommission = async (seller: Id | string) => {
  const [{ rate }, user] = await Promise.all([
    platformCommission(),
    User.findById(seller).select('seller.commissionRate').lean() as unknown as Promise<{ seller?: { commissionRate?: number | null } } | null>,
  ]);
  const mine = user?.seller?.commissionRate;
  return typeof mine === 'number' ? { rate: mine, source: 'seller' as const } : { rate, source: 'platform' as const };
};
