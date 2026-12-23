import type { BusinessType, PublicStore } from '@shopsphere/shared';
import type mongoose from 'mongoose';
import StoreFollow from '../models/StoreFollow.ts';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { followerNotice } from '../views/notifications/index.ts';
import { loadCategoryTree } from './categoryTree.ts';
import { tell } from './noticeDelivery.ts';

// Sellers' public stores. The shop itself is User.seller; customers can only open approved ones.

type Id = mongoose.Types.ObjectId;

export interface StoreRecord {
  _id: Id;
  createdAt: Date;
  seller: {
    shopName: string;
    slug: string;
    description?: string;
    businessType: BusinessType;
    status: string;
    logo?: { secure_url: string };
    banner?: { secure_url: string };
    category?: string;
    location?: string;
    contactEmail?: string;
    contactPhone?: string;
  };
}

/** The stores customers may open. */
export const OPEN_STORE = {
  role: 'seller',
  isActive: { $ne: false },
  'seller.status': 'approved',
  // Closed, waiting to be deleted: the shop is hidden too.
  deletionScheduledAt: null,
};

/** By its address, or one it had before. Null when customers may not open it. */
export const findStore = async (slug: string) =>
  (await User.findOne({
    ...OPEN_STORE,
    $or: [{ 'seller.slug': slug }, { 'seller.previousSlugs': slug }],
  })
    .select('createdAt seller')
    .lean()) as unknown as StoreRecord | null;

/** Only what is meant for everyone: never the account's own name, email, phone or id. */
export const publicStore = async ({ seller, createdAt }: StoreRecord): Promise<BeforeJson<PublicStore>> => {
  const category = seller.category ? (await loadCategoryTree()).bySlug.get(seller.category) : undefined;
  return {
    shopName: seller.shopName,
    slug: seller.slug,
    logo: seller.logo?.secure_url ?? '',
    banner: seller.banner?.secure_url ?? '',
    description: seller.description ?? '',
    businessType: seller.businessType,
    category: category?.visible ? { slug: category.slug, name: category.name } : null,
    location: seller.location ?? '',
    contactEmail: seller.contactEmail ?? '',
    contactPhone: seller.contactPhone ?? '',
    isVerified: seller.status === 'approved',
    memberSince: createdAt,
  };
};

// ---------- Names and addresses ----------

const notMe = (me?: Id) => (me ? { _id: { $ne: me } } : {});

/** Is this another shop's address, now or before? */
export const slugTaken = async (slug: string, me?: Id) =>
  Boolean(await User.exists({ ...notMe(me), $or: [{ 'seller.slug': slug }, { 'seller.previousSlugs': slug }] }));

/** Does another shop have this name? `key`: the name as a slug. */
export const nameTaken = async (key: string, me?: Id) =>
  Boolean(
    await User.exists({
      ...notMe(me),
      $or: [{ 'seller.nameKey': key }, { 'seller.nameKey': { $exists: false }, 'seller.slug': key }],
    }),
  );

/** For a new shop, whose first address is its name. */
export const shopTaken = async (key: string) => (await nameTaken(key)) || (await slugTaken(key));

// ---------- Following ----------

export const isFollowing = async (user: string, seller: Id) => Boolean(await StoreFollow.exists({ user, seller }));

/** Following a store twice changes nothing. The seller hears about each follower once, also if they leave and come back. */
export const follow = async (user: string, store: StoreRecord) => {
  try {
    await StoreFollow.create({ user, seller: store._id });
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code !== 11000) throw err;
    return;
  }
  await tell(store._id, `follow:${user}`, followerNotice(store.seller.slug));
};

export const unfollow = (user: string, seller: Id) => StoreFollow.deleteOne({ user, seller });
