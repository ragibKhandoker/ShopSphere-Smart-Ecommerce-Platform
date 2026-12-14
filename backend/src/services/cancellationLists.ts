import type {
  CancellationListResponse,
  CancellationQuery,
  CancellationRecord,
  CancelRequestListResponse,
  CancelRequestQuery,
  CancelRequestRecord,
  OrderStatus,
  PaymentStatus,
} from '@shopsphere/shared';
import type mongoose from 'mongoose';
import Order, { publicCancellation, publicCancelRequest, type CancellationDoc } from '../models/Order.ts';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { sellerKey, type FulfillmentRecord } from './fulfillments.ts';
import { containing } from './inventory.ts';

// What admins see of all orders: what was cancelled, which refunds are waiting, and which requests of
// customers have no answer yet.

type Id = mongoose.Types.ObjectId;

interface OrderSummary {
  _id: Id;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  user: Id;
}

const summary = (o: OrderSummary) => ({ id: String(o._id), orderNumber: o.orderNumber, status: o.status, paymentStatus: o.paymentStatus });

/** Names of accounts, '' for deleted ones. */
const namesOf = async (ids: Id[]) => {
  const users = (await User.find({ _id: { $in: ids } }).select('name').lean()) as unknown as { _id: Id; name: string }[];
  const names = new Map(users.map((u) => [String(u._id), u.name]));
  return (id: Id) => names.get(String(id)) ?? '';
};

const DELETED = 'Deleted account';

type Page<T> = { rows: T[]; total: { n: number }[] };

const pageOf = ({ page, limit }: { page: number; limit: number }) => ({
  rows: [{ $skip: skipFor({ page, limit }) }, { $limit: limit }],
  total: [{ $count: 'n' }],
});

type Body<T> = BeforeJson<Omit<T, 'success'>>;

export const listCancellations = async ({ by, refund, search, page, limit }: Required<CancellationQuery>): Promise<Body<CancellationListResponse>> => {
  const one = {
    ...(by !== 'all' && { 'cancellations.role': by }),
    ...(refund === 'any' && { 'cancellations.refund': { $exists: true } }),
    ...(refund !== 'all' && refund !== 'any' && { 'cancellations.refund.status': refund }),
    ...(search && {
      $or: [{ orderNumber: containing(search.replace(/^#/, '')) }, { 'cancellations.items.title': containing(search) }],
    }),
  };
  type Row = OrderSummary & { cancellations: CancellationDoc; fulfillments: Pick<FulfillmentRecord, 'seller' | 'shopName'>[] };
  const [[found], openRequests, openRefunds] = await Promise.all([
    Order.aggregate<Page<Row>>([
      // First the orders, with the help of the index; then the cancellations one by one.
      { $match: { 'cancellations.at': { $exists: true }, ...one } },
      { $project: { orderNumber: 1, status: 1, paymentStatus: 1, user: 1, cancellations: 1, 'fulfillments.seller': 1, 'fulfillments.shopName': 1 } },
      { $unwind: '$cancellations' },
      { $match: one },
      { $sort: { 'cancellations.at': -1, 'cancellations._id': -1 } },
      { $facet: pageOf({ page, limit }) },
    ]),
    Order.countDocuments({ 'fulfillments.cancelRequest.status': 'open' }),
    Order.aggregate<{ n: number }>([
      { $match: { 'cancellations.refund.status': { $in: ['pending', 'processing', 'failed'] } } },
      { $unwind: '$cancellations' },
      { $match: { 'cancellations.refund.status': { $in: ['pending', 'processing', 'failed'] } } },
      { $count: 'n' },
    ]),
  ]);
  const nameOf = await namesOf(found.rows.flatMap((r) => [r.user, r.cancellations.by]));
  const total = found.total[0]?.n ?? 0;
  return {
    cancellations: found.rows.map(
      (row): BeforeJson<CancellationRecord> => ({
        ...publicCancellation(row.cancellations),
        order: summary(row),
        customerName: nameOf(row.user) || DELETED,
        byName: nameOf(row.cancellations.by),
        shops: [...new Set(row.cancellations.items.map((i) => sellerKey(i.seller)))].map(
          (seller) => (seller && row.fulfillments.find((f) => sellerKey(f.seller) === seller)?.shopName) || 'ShopSphere',
        ),
      }),
    ),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    openRequests,
    openRefunds: openRefunds[0]?.n ?? 0,
  };
};

export const listCancelRequests = async ({ status, page, limit }: Required<CancelRequestQuery>): Promise<Body<CancelRequestListResponse>> => {
  const one = { 'fulfillments.cancelRequest.status': status === 'all' ? { $exists: true } : status };
  type Row = OrderSummary & {
    items: { title: string; quantity: number; cancelledQuantity?: number; seller?: Id }[];
    fulfillments: FulfillmentRecord & { cancelRequest: NonNullable<FulfillmentRecord['cancelRequest']> };
  };
  const [found] = await Order.aggregate<Page<Row>>([
    { $match: one },
    { $project: { orderNumber: 1, status: 1, paymentStatus: 1, user: 1, items: 1, fulfillments: 1 } },
    { $unwind: '$fulfillments' },
    { $match: one },
    // Those who wait longest first; answered ones newest first.
    { $sort: { 'fulfillments.cancelRequest.at': status === 'open' ? 1 : -1, _id: -1 } },
    { $facet: pageOf({ page, limit }) },
  ]);
  const nameOf = await namesOf(found.rows.map((r) => r.user));
  const total = found.total[0]?.n ?? 0;
  return {
    requests: found.rows.map((row): BeforeJson<CancelRequestRecord> => {
      const part = row.fulfillments;
      return {
        ...publicCancelRequest(part.cancelRequest),
        order: summary(row),
        customerName: nameOf(row.user) || DELETED,
        fulfillmentId: String(part._id),
        shopName: part.shopName,
        partStatus: part.status,
        items: row.items.filter((i) => sellerKey(i.seller) === sellerKey(part.seller)).map(({ title, quantity }) => ({ title, quantity })),
      };
    }),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
  };
};
