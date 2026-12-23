import type { MyReview, SaveReviewRequest, Stars, StoreReview } from '@shopsphere/shared';
import mongoose from 'mongoose';
import Order from '../models/Order.ts';
import Product, { LIVE } from '../models/Product.js';
import Review from '../models/Review.ts';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { reviewNotice } from '../views/notifications/index.ts';
import { tell } from './noticeDelivery.ts';

// Reviews of sellers' products, by customers whose order of it was delivered and paid for.
// ShopSphere's own products have no seller: they can't be reviewed, and keep the rating they were added with.

type Id = mongoose.Types.ObjectId;

const oneDecimal = (n: number) => Math.round(n * 10) / 10;

// ---------- Reading ----------

/** How many reviews a store has, their average, and how many there are of each number of stars. */
export const ratingSummary = async (seller: Id) => {
  const rows = await Review.aggregate<{ _id: Stars; n: number }>([
    { $match: { seller } },
    { $group: { _id: '$rating', n: { $sum: 1 } } },
  ]);
  const stars: Record<Stars, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const { _id, n } of rows) stars[_id] = n;
  const reviews = rows.reduce((sum, r) => sum + r.n, 0);
  const rating = reviews ? oneDecimal(rows.reduce((sum, r) => sum + r._id * r.n, 0) / reviews) : 0;
  return { rating, reviews, stars };
};

/** "Rahim Ahmed Khan" -> "Rahim K.": reviews are public, full names needn't be. */
export const publicName = (name = '') => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return parts[0] ?? 'ShopSphere customer';
  return `${parts[0]} ${[...parts[parts.length - 1]][0].toUpperCase()}.`;
};

export const storeReviews = async (seller: Id, { page, limit, rating }: { page: number; limit: number; rating?: number }) => {
  const filter = { seller, ...(rating && { rating }) };
  const [docs, total, summary] = await Promise.all([
    Review.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .skip(skipFor({ page, limit }))
      .limit(limit)
      .populate('user', 'name avatar')
      .lean(),
    Review.countDocuments(filter),
    ratingSummary(seller),
  ]);
  const products = await Product.find({ ...LIVE, _id: { $in: docs.map((d) => d.product) } }).select('_id').lean();
  const live = new Set(products.map((p) => String(p._id)));

  const reviews = docs.map((d): BeforeJson<StoreReview> => {
    const customer = d.user as unknown as { name?: string; avatar?: string } | null; // null: account deleted
    return {
      id: String(d._id),
      rating: d.rating,
      comment: d.comment,
      createdAt: d.createdAt,
      customer: { name: publicName(customer?.name), avatar: customer?.avatar ?? '' },
      product: { id: live.has(String(d.product)) ? String(d.product) : null, title: d.productTitle, image: d.productImage },
    };
  });
  return { reviews, total, page, pages: Math.ceil(total / limit), summary };
};

interface ReviewDoc {
  product: Id;
  rating: number;
  comment: string;
  updatedAt: Date;
}

const myReview = (d: ReviewDoc): BeforeJson<MyReview> => ({
  productId: String(d.product),
  rating: d.rating,
  comment: d.comment,
  updatedAt: d.updatedAt,
});

export const reviewsBy = async (userId: string, productIds: string[]) =>
  (await Review.find({ user: userId, product: { $in: productIds } }).lean()).map(myReview);

/** What its customers say of one product, for its page and search engines (docs/SEO.md): counted from the reviews themselves. */
export const productReviewSummary = async (product: Id) => {
  const [row] = await Review.aggregate<{ rating: number; count: number }>([{ $match: { product } }, { $group: { _id: null, rating: { $avg: '$rating' }, count: { $sum: 1 } } }]);
  return row ? { rating: oneDecimal(row.rating), count: row.count } : null;
};

// ---------- Writing ----------

/** Product cards, the rating filter and "Highest rated" read the product itself. */
const updateProductRating = async (product: Id) => {
  const [row] = await Review.aggregate<{ rating: number; reviews: number }>([
    { $match: { product } },
    { $group: { _id: null, rating: { $avg: '$rating' }, reviews: { $sum: 1 } } },
  ]);
  await Product.updateOne(
    { _id: product },
    { $set: { rating: oneDecimal(row?.rating ?? 0), reviews: row?.reviews ?? 0 } },
    { timestamps: false },
  );
};

type SaveResult = { review: BeforeJson<MyReview>; created: boolean } | { problem: 'not_purchased' | 'own_product' };

/** Tells the seller. Once per customer and product: changing a review, or writing it again, is no news. */
const reportReview = async (seller: Id, user: Id, product: Id, review: { title: string; rating: number; comment: string }) => {
  const shop = (await User.findById(seller).select('seller.slug').lean()) as { seller?: { slug: string } } | null;
  if (shop?.seller) await tell(seller, `review:${user}:${product}`, reviewNotice({ slug: shop.seller.slug, ...review }));
};

/** `userId` comes from the access token. */
export const saveReview = async (userId: string, { productId, rating, comment = '' }: SaveReviewRequest): Promise<SaveResult> => {
  const user = new mongoose.Types.ObjectId(userId);
  const product = new mongoose.Types.ObjectId(productId);

  const orders = await Order.find({
    user,
    status: 'delivered',
    paymentStatus: 'paid',
    items: { $elemMatch: { product, seller: { $type: 'objectId' } } },
  })
    .sort({ createdAt: -1 })
    .select('items fulfillments.seller fulfillments.status')
    .lean();
  // The order arrived, but its seller may have cancelled their part of it.
  const [bought] = orders.flatMap(({ _id, items, fulfillments }) => {
    const item = items.find((i) => i.product.equals(product));
    const arrived = item?.seller && item.quantity > (item.cancelledQuantity ?? 0) && fulfillments.some((f) => f.status === 'delivered' && f.seller?.equals(item.seller!));
    return arrived ? [{ orderId: _id, item, seller: item.seller! }] : [];
  });
  if (!bought) return { problem: 'not_purchased' };
  const { orderId, item, seller } = bought;
  if (seller.equals(user)) return { problem: 'own_product' };

  const write = () =>
    Review.findOneAndUpdate(
      { user, product },
      {
        $set: { rating, comment },
        $setOnInsert: { seller, order: orderId, productTitle: item.title, productImage: item.image },
      },
      { upsert: true, returnDocument: 'after', runValidators: true, includeResultMetadata: true },
    );
  // Sent twice at once: one insert loses, and finds the other's the second time.
  const result = await write().catch((err) => {
    if (err?.code !== 11000) throw err;
    return write();
  });
  await updateProductRating(product);
  const created = !result.lastErrorObject?.updatedExisting;
  if (created) await reportReview(seller, user, product, { title: item.title, rating, comment });
  return { review: myReview(result.value as unknown as ReviewDoc), created };
};

/** False when there was none. */
export const deleteReview = async (userId: string, productId: string) => {
  const review = await Review.findOneAndDelete({ user: userId, product: productId });
  if (review) await updateProductRating(review.product);
  return Boolean(review);
};
