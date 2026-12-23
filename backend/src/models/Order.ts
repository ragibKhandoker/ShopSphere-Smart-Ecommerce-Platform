import type {
  AdminCancelReason,
  CancelReason,
  CancelRequest,
  CancelRole,
  CodVerificationState,
  CustomerCancelOption,
  CustomerCancelReason,
  DeliveryFailureReason,
  FulfillmentStatus,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  RefundStatus,
  ReturnReason,
  ReturnStatus,
  SellerCancelReason,
  SellerSettableStatus,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import { COUPON_TYPES } from './Coupon.ts';
import { encryptedFieldsPlugin } from './plugins/encryptedFields.ts';

export const ORDER_STATUSES = ['placed', 'shipped', 'delivered', 'cancelled'] as const satisfies readonly OrderStatus[];

// Which status of a whole order may follow which, for admins. Delivered and cancelled are final.
// Cancelling has rules of its own, further down.
// The status of the order itself is never set directly: it follows from its parts (services/fulfillments.ts).
export const NEXT_STATUSES: Record<OrderStatus, OrderStatus[]> = {
  placed: ['shipped'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

// Every order has one part for each seller, and one for ShopSphere's own products.
export const FULFILLMENT_STATUSES = [
  'pending',
  'confirmed',
  'processing',
  'packed',
  'shipped',
  'out_for_delivery',
  'delivery_failed',
  'delivered',
  'cancelled',
  'returned',
] as const satisfies readonly FulfillmentStatus[];

/** What a seller may change their part to. Never backwards, and no step is skipped. */
export const SELLER_NEXT: Record<FulfillmentStatus, SellerSettableStatus[]> = {
  pending: ['confirmed'],
  confirmed: ['processing'],
  processing: ['packed'],
  packed: ['shipped'],
  shipped: ['out_for_delivery', 'delivered', 'delivery_failed'],
  out_for_delivery: ['delivered', 'delivery_failed'],
  // Another try. Cancelling it is up to an admin.
  delivery_failed: ['out_for_delivery'],
  delivered: [],
  cancelled: [],
  returned: [],
};

/** What an admin may change one part to: the steps of NEXT_STATUSES, and what went wrong on the way. */
export const ADMIN_NEXT: Record<FulfillmentStatus, ('shipped' | 'delivered' | 'delivery_failed')[]> = {
  pending: ['shipped'],
  confirmed: ['shipped'],
  processing: ['shipped'],
  packed: ['shipped'],
  shipped: ['delivered', 'delivery_failed'],
  out_for_delivery: ['delivered', 'delivery_failed'],
  delivery_failed: ['shipped'],
  delivered: [],
  cancelled: [],
  returned: [],
};

// Who can cancel a part while it has which status (docs/CANCELLATIONS.md).
/** The customer, until the seller starts preparing it… */
export const CUSTOMER_CAN_CANCEL: readonly FulfillmentStatus[] = ['pending', 'confirmed'];
/** …and while it is being prepared they can ask the seller. */
export const CUSTOMER_CAN_ASK: readonly FulfillmentStatus[] = ['processing', 'packed'];
/** Sellers, until the parcel is on its way. */
export const SELLER_CAN_CANCEL: readonly FulfillmentStatus[] = ['pending', 'confirmed', 'processing', 'packed'];
/** Admins also when the parcel couldn't be handed over: it comes back. */
export const ADMIN_CAN_CANCEL: readonly FulfillmentStatus[] = [...SELLER_CAN_CANCEL, 'delivery_failed'];
/** Only an admin, as an exception that needs an explanation. Nobody can cancel what came back or is cancelled. */
export const ADMIN_CAN_OVERRIDE: readonly FulfillmentStatus[] = ['shipped', 'out_for_delivery', 'delivered'];

export const CUSTOMER_CANCEL_REASONS = [
  'changed_mind',
  'ordered_by_mistake',
  'found_better_price',
  'delivery_too_slow',
  'wrong_product',
  'payment_issue',
  'other',
] as const satisfies readonly CustomerCancelReason[];
export const SELLER_CANCEL_REASONS = ['out_of_stock', 'unavailable', 'pricing_error', 'unable_to_fulfil', 'other'] as const satisfies readonly SellerCancelReason[];
export const ADMIN_CANCEL_REASONS = [
  'fraud',
  'payment_issue',
  'policy_violation',
  'customer_request',
  'seller_dispute',
  'unavailable',
  'delivery_issue',
  'other',
] as const satisfies readonly AdminCancelReason[];

/** As they are written in emails and in the history of a part. */
export const CANCEL_REASON_LABELS: Record<CancelReason, string> = {
  changed_mind: 'Changed my mind',
  ordered_by_mistake: 'Ordered by mistake',
  found_better_price: 'Found a better price',
  delivery_too_slow: 'Delivery taking too long',
  wrong_product: 'Wrong product ordered',
  out_of_stock: 'Product out of stock',
  unavailable: 'Product unavailable',
  pricing_error: 'Pricing or listing error',
  unable_to_fulfil: 'Unable to fulfill order',
  fraud: 'Fraudulent order',
  payment_issue: 'Payment issue',
  policy_violation: 'Policy violation',
  customer_request: 'Customer request',
  seller_dispute: 'Seller dispute',
  delivery_issue: 'Delivery issue',
  other: 'Other',
};

export const CANCEL_ROLES = ['customer', 'seller', 'admin'] as const satisfies readonly CancelRole[];
export const REFUND_STATUSES = ['pending', 'processing', 'refunded', 'failed'] as const satisfies readonly RefundStatus[];
export const CANCEL_REQUEST_STATUSES = ['open', 'accepted', 'declined'] as const satisfies readonly CancelRequest['status'][];

// Returns of delivered items (docs/RETURNS.md, services/returns.ts).
export const RETURN_REASONS = ['damaged', 'defective', 'wrong_item', 'not_as_described', 'size_fit', 'changed_mind', 'other'] as const satisfies readonly ReturnReason[];
export const RETURN_REASON_LABELS: Record<ReturnReason, string> = {
  damaged: 'Arrived damaged',
  defective: 'Defective or not working',
  wrong_item: 'Wrong item delivered',
  not_as_described: 'Not as described',
  size_fit: 'Size or fit issue',
  changed_mind: 'Changed my mind',
  other: 'Other',
};
export const RETURN_STATUSES = ['requested', 'approved', 'rejected', 'completed'] as const satisfies readonly ReturnStatus[];
/** Days after delivery in which a return can be asked for: the shop's 7-day return policy. RETURN_WINDOW_DAYS changes it (1–60). */
export const returnWindowDays = () => {
  const days = Number(process.env.RETURN_WINDOW_DAYS);
  return Number.isInteger(days) && days >= 1 && days <= 60 ? days : 7;
};

/** Why a parcel couldn't be handed over (docs/COD_RISK.md). */
export const DELIVERY_FAILURE_REASONS = [
  'CUSTOMER_UNAVAILABLE',
  'CUSTOMER_REFUSED',
  'WRONG_ADDRESS',
  'COURIER_ISSUE',
  'WEATHER_OR_EXTERNAL_ISSUE',
  'OTHER',
] as const satisfies readonly DeliveryFailureReason[];
export const DELIVERY_FAILURE_LABELS: Record<DeliveryFailureReason, string> = {
  CUSTOMER_UNAVAILABLE: 'Customer unavailable',
  CUSTOMER_REFUSED: 'Customer refused the parcel',
  WRONG_ADDRESS: 'Wrong or incomplete address',
  COURIER_ISSUE: 'Courier issue',
  WEATHER_OR_EXTERNAL_ISSUE: 'Weather or other outside cause',
  OTHER: 'Other',
};
export const COD_VERIFICATION_STATES = ['none', 'confirmation', 'phone', 'review', 'approved', 'rejected'] as const satisfies readonly CodVerificationState[];

/** Only cash on delivery for now: card / bKash / Nagad need a payment gateway first. */
export const PAYMENT_METHODS = ['cod'] as const satisfies readonly PaymentMethod[];
const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded'] as const satisfies readonly PaymentStatus[];

/** What the customer is emailed about (services/orderNotifications.ts). */
export type OrderEvent = OrderStatus | 'paid';
/** The same about one part of the order: "packed:<id of the part>". */
export type FulfillmentEvent = `${FulfillmentStatus}:${string}`;
/** A cancellation or its refund, by the id of the cancellation; or a request, by the id of the part. */
export type CancellationEvent = `${'cancellation' | 'refunded' | 'cancel_asked' | 'cancel_declined'}:${string}`;
/** A return, by its id: asked for, answered, the items came back, or the money was sent. */
export type ReturnNoticeEvent = `${'return_requested' | 'return_approved' | 'return_rejected' | 'return_completed' | 'return_refunded'}:${string}`;

export const FREE_SHIPPING_MIN = 999;
export const SHIPPING_FEE = 60;
export const MAX_ORDER_ITEMS = 20;
export const MAX_ITEM_QTY = 10;
export const MAX_NOTE_LENGTH = 500;

// The campaign a line was bought in. campaignProduct says whose campaign stock a cancellation gives back.
const orderItemCampaignSchema = new mongoose.Schema(
  {
    campaignId: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', required: true },
    campaignProduct: { type: mongoose.Schema.Types.ObjectId, ref: 'CampaignProduct', required: true },
    name: { type: String, required: true },
    regularPrice: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

// One line of an order. Title, image and price are copied from the product when the order
// is placed, so the order stays correct even if the product changes or is deleted later.
const orderItemSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    title: { type: String, required: true },
    brand: { type: String, default: '' },
    image: { type: String, default: '' },
    price: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1, max: MAX_ITEM_QTY },
    // How many of them were cancelled (services/cancellations.ts).
    cancelledQuantity: { type: Number, min: 0 },
    // How many came back in completed returns (services/returns.ts).
    returnedQuantity: { type: Number, min: 0 },
    // The coupon took nothing off this line: it is only for other products.
    fullPrice: { type: Boolean },
    // Who sells it (empty for ShopSphere's own products), so sellers can see their orders.
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    // Bought at a campaign price (docs/CAMPAIGNS.md): which campaign, and what it would have cost without.
    campaign: { type: orderItemCampaignSchema, default: undefined },
  },
  { _id: false },
);

// Copy of the delivery address at the time of the order. phone and street are stored encrypted
// (encryptedFieldsPlugin below, docs/DATA_ENCRYPTION_MIGRATION.md); the rest stays searchable.
const shippingAddressSchema = new mongoose.Schema(
  {
    fullName: { type: String, required: true },
    phone: { type: String, required: true },
    street: { type: String, required: true },
    city: { type: String, required: true },
    state: { type: String, required: true },
    postalCode: { type: String, required: true },
    country: { type: String, required: true },
  },
  { _id: false },
);

// Every status the order has reached, with when: this drives the tracking timeline.
const statusEventSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ORDER_STATUSES, required: true },
    at: { type: Date, required: true, default: Date.now },
  },
  { _id: false },
);

// How a shipped order travels. Every field is optional: only what the sender knows is filled in.
const shipmentSchema = new mongoose.Schema(
  {
    courier: { type: String },
    trackingNumber: { type: String },
    trackingUrl: { type: String },
    // A calendar day, YYYY-MM-DD, so it reads the same in every time zone.
    estimatedDelivery: { type: String },
  },
  { _id: false },
);

// Every step of one part of the order. Only ever added to.
const fulfillmentEventSchema = new mongoose.Schema(
  {
    status: { type: String, enum: FULFILLMENT_STATUSES, required: true },
    at: { type: Date, required: true, default: Date.now },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    role: { type: String, enum: CANCEL_ROLES, required: true },
    note: { type: String, default: '' },
    // delivery_failed: why (docs/COD_RISK.md). Missing on failures from before this was kept.
    failureReason: { type: String, enum: DELIVERY_FAILURE_REASONS },
  },
  { _id: false },
);

// Cash on delivery checks (docs/COD_RISK.md, services/codRisk). Set when the order is placed, changed by the customer's
// phone code or confirmation and by admins. `hold`: sellers and admins can't move the order on yet (cancelling still works).
const codVerificationSchema = new mongoose.Schema(
  {
    state: { type: String, enum: COD_VERIFICATION_STATES, required: true, default: 'none' },
    hold: { type: Boolean, default: false },
    assessment: { type: mongoose.Schema.Types.ObjectId, ref: 'CODRiskAssessment' },
    confirmedAt: { type: Date, default: null },
    updatedAt: { type: Date },
  },
  { _id: false },
);

// The customer asked to cancel a part that was already being prepared.
const cancelRequestSchema = new mongoose.Schema(
  {
    status: { type: String, enum: CANCEL_REQUEST_STATUSES, required: true },
    reason: { type: String, enum: CUSTOMER_CANCEL_REASONS, required: true },
    description: { type: String, default: '' },
    at: { type: Date, required: true },
    answer: { type: String, default: '' },
    answeredAt: { type: Date, default: null },
    answeredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false },
);

// Money to give back. Only an admin moves it on: there is no payment gateway that could.
const refundSchema = new mongoose.Schema(
  {
    status: { type: String, enum: REFUND_STATUSES, required: true },
    amount: { type: Number, required: true, min: 0 },
    updatedAt: { type: Date, required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reference: { type: String, default: '' },
  },
  { _id: false },
);

// Who cancelled what, when and why. Only ever added to.
const cancellationSchema = new mongoose.Schema({
  at: { type: Date, required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: CANCEL_ROLES, required: true },
  reason: { type: String, enum: Object.keys(CANCEL_REASON_LABELS) as CancelReason[], required: true },
  description: { type: String, default: '' },
  type: { type: String, enum: ['order', 'items'], required: true },
  requested: { type: Boolean, default: false },
  override: { type: Boolean, default: false },
  items: [
    new mongoose.Schema(
      {
        product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
        title: { type: String, required: true },
        image: { type: String, default: '' },
        price: { type: Number, required: true, min: 0 },
        seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        quantity: { type: Number, required: true, min: 1 },
        previousStatus: { type: String, enum: FULFILLMENT_STATUSES, required: true },
      },
      { _id: false },
    ),
  ],
  // Of the whole order, before and after. Missing on those from before this was kept.
  previousOrderStatus: { type: String, enum: ORDER_STATUSES },
  newOrderStatus: { type: String, enum: ORDER_STATUSES },
  amount: { type: Number, required: true, min: 0 },
  refund: { type: refundSchema },
  stockRestoredAt: { type: Date, default: null },
  requestId: { type: String },
});

// Delivered items that the customer sends back. Items and quantities never change; the status moves on.
const returnSchema = new mongoose.Schema({
  at: { type: Date, required: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  // The part the items were delivered in, and its seller (empty for ShopSphere's own products).
  fulfillment: { type: mongoose.Schema.Types.ObjectId, required: true },
  seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reason: { type: String, enum: RETURN_REASONS, required: true },
  description: { type: String, default: '' },
  items: [
    new mongoose.Schema(
      {
        product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
        title: { type: String, required: true },
        image: { type: String, default: '' },
        price: { type: Number, required: true, min: 0 },
        seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        quantity: { type: Number, required: true, min: 1 },
      },
      { _id: false },
    ),
  ],
  status: { type: String, enum: RETURN_STATUSES, required: true },
  history: [
    new mongoose.Schema(
      {
        status: { type: String, enum: RETURN_STATUSES, required: true },
        at: { type: Date, required: true },
        by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        role: { type: String, enum: CANCEL_ROLES, required: true },
        note: { type: String, default: '' },
      },
      { _id: false },
    ),
  ],
  // Set when the items came back: what the customer gets back.
  amount: { type: Number, min: 0, default: 0 },
  refund: { type: refundSchema },
  restock: { type: Boolean, default: false },
  stockRestoredAt: { type: Date, default: null },
  requestId: { type: String },
});

// One seller's part of the order: which lines those are follows from the seller of each line.
const fulfillmentSchema = new mongoose.Schema({
  // Empty for ShopSphere's own products.
  seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  shopName: { type: String, default: '' },
  status: { type: String, enum: FULFILLMENT_STATUSES, required: true, default: 'pending' },
  statusHistory: { type: [fulfillmentEventSchema], default: [] },
  subtotal: { type: Number, required: true, min: 0 },
  // This part's share of the coupon: what the customer saves less when the part is cancelled.
  discount: { type: Number, min: 0, default: 0 },
  // The platform commission in % that applied when the order was placed (services/commission.ts). Missing on
  // ShopSphere's own part and on orders placed before commissions were recorded: no fee on those.
  commissionRate: { type: Number, min: 0, max: 100, immutable: true },
  shipment: { type: shipmentSchema },
  cancelReason: { type: String },
  cancelRequest: { type: cancelRequestSchema },
});

/** In an aggregation: how many of a line weren't cancelled or returned. `line` is the path of the line. */
export const unitsLeft = (line: string) => ({
  $subtract: [`${line}.quantity`, { $add: [{ $ifNull: [`${line}.cancelledQuantity`, 0] }, { $ifNull: [`${line}.returnedQuantity`, 0] }] }],
});

/** What the customer can do about a part. */
export const customerOption = (status: FulfillmentStatus, asked: boolean): CustomerCancelOption => {
  if (CUSTOMER_CAN_CANCEL.includes(status)) return 'cancel';
  return CUSTOMER_CAN_ASK.includes(status) && !asked ? 'request' : 'none';
};

export interface CancelRequestRecord extends Omit<CancelRequest, 'at' | 'answeredAt'> {
  at: Date;
  answeredAt?: Date | null;
}

/** Without who answered. */
export const publicCancelRequest = ({ status, reason, description, at, answer, answeredAt }: CancelRequestRecord) => ({
  status,
  reason,
  description: description ?? '',
  at,
  answer: answer ?? '',
  answeredAt: answeredAt ?? null,
});

export interface CancellationDoc {
  _id: mongoose.Types.ObjectId;
  at: Date;
  by: mongoose.Types.ObjectId;
  role: CancelRole;
  reason: CancelReason;
  description?: string;
  type: 'order' | 'items';
  requested?: boolean;
  override?: boolean;
  items: {
    product: mongoose.Types.ObjectId;
    title: string;
    image?: string;
    price: number;
    seller?: mongoose.Types.ObjectId;
    quantity: number;
    previousStatus: FulfillmentStatus;
  }[];
  previousOrderStatus?: OrderStatus;
  newOrderStatus?: OrderStatus;
  amount: number;
  refund?: { status: RefundStatus; amount: number; updatedAt: Date; reference?: string };
  stockRestoredAt?: Date | null;
  requestId?: string;
}

export interface ReturnDoc {
  _id: mongoose.Types.ObjectId;
  at: Date;
  by: mongoose.Types.ObjectId;
  fulfillment: mongoose.Types.ObjectId;
  seller?: mongoose.Types.ObjectId;
  reason: ReturnReason;
  description?: string;
  items: { product: mongoose.Types.ObjectId; title: string; image?: string; price: number; seller?: mongoose.Types.ObjectId; quantity: number }[];
  status: ReturnStatus;
  history: { status: ReturnStatus; at: Date; by?: mongoose.Types.ObjectId; role: CancelRole; note?: string }[];
  amount?: number;
  refund?: { status: RefundStatus; amount: number; updatedAt: Date; reference?: string };
  restock?: boolean;
  stockRestoredAt?: Date | null;
  requestId?: string;
}

/** Without the accounts behind it. `shopName` comes from its part. */
export const publicReturn = (r: ReturnDoc, shopName = '') => ({
  id: String(r._id),
  fulfillmentId: String(r.fulfillment),
  shopName,
  at: r.at,
  reason: r.reason,
  description: r.description ?? '',
  items: r.items.map(({ product, title, image, price, quantity }) => ({ product: String(product), title, image: image ?? '', price, quantity })),
  status: r.status,
  history: r.history.map(({ status, at, role, note }) => ({ status, at, by: role, note: note ?? '' })),
  amount: r.amount ?? 0,
  refund: r.refund ? { status: r.refund.status, amount: r.refund.amount, updatedAt: r.refund.updatedAt, reference: r.refund.reference ?? '' } : null,
  restocked: Boolean(r.restock && r.stockRestoredAt),
});

/** Delivered: until when the customer can ask to return items of the part. */
export const returnUntilOf = (part: { status: string; statusHistory?: { status: string; at: Date }[] }) => {
  if (part.status !== 'delivered') return null;
  const delivered = [...(part.statusHistory ?? [])].reverse().find((e) => e.status === 'delivered');
  return delivered ? new Date(new Date(delivered.at).getTime() + returnWindowDays() * 86_400_000) : null;
};

/** Without the accounts behind it. */
export const publicCancellation = (c: CancellationDoc) => ({
  id: String(c._id),
  at: c.at,
  by: c.role,
  reason: c.reason,
  description: c.description ?? '',
  type: c.type,
  requested: c.requested ?? false,
  override: c.override ?? false,
  items: c.items.map(({ product, title, image, price, quantity, previousStatus }) => ({
    product: String(product),
    title,
    image: image ?? '',
    price,
    quantity,
    previousStatus,
  })),
  orderStatus: c.previousOrderStatus && c.newOrderStatus ? { from: c.previousOrderStatus, to: c.newOrderStatus } : null,
  amount: c.amount,
  refund: c.refund
    ? { status: c.refund.status, amount: c.refund.amount, updatedAt: c.refund.updatedAt, reference: c.refund.reference ?? '' }
    : null,
  stockRestoredAt: c.stockRestoredAt ?? null,
});

/** The part as customers and admins get it: without who changed it, or the seller's own notes. */
const publicFulfillment = ({ _id, seller, shopName, status, statusHistory, subtotal, shipment, cancelReason, cancelRequest }: Record<string, unknown>) => ({
  id: String(_id),
  ...(seller ? { seller } : {}),
  shopName,
  status,
  statusHistory: (statusHistory as { status: string; at: Date }[]).map(({ status, at }) => ({ status, at })),
  subtotal,
  ...(shipment ? { shipment } : {}),
  ...(cancelReason ? { cancelReason } : {}),
  customerCancel: customerOption(status as FulfillmentStatus, Boolean(cancelRequest)),
  ...(cancelRequest ? { cancelRequest: publicCancelRequest(cancelRequest as CancelRequestRecord) } : {}),
  returnUntil: returnUntilOf({ status: status as string, statusHistory: statusHistory as { status: string; at: Date }[] }),
});

// (Immutable one by one as well: on the whole, it doesn't stop an update of a single field.)
const orderCouponSchema = new mongoose.Schema(
  {
    couponId: { type: mongoose.Schema.Types.ObjectId, ref: 'Coupon', required: true, immutable: true },
    type: { type: String, enum: COUPON_TYPES, required: true, immutable: true },
    value: { type: Number, required: true, min: 0, immutable: true },
    maxDiscount: { type: Number, default: null, immutable: true },
    // What the products cost that it took something off.
    eligibleSubtotal: { type: Number, required: true, min: 0, immutable: true },
  },
  { _id: false },
);

const orderSchema = new mongoose.Schema(
  {
    // Short number shown to customers, e.g. SS-261210-48213.
    orderNumber: { type: String, required: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    items: {
      type: [orderItemSchema],
      validate: [(v: unknown[]) => v.length > 0 && v.length <= MAX_ORDER_ITEMS, 'An order needs 1 to 20 items'],
    },
    shippingAddress: { type: shippingAddressSchema, required: true },
    paymentMethod: { type: String, enum: PAYMENT_METHODS, required: true, default: 'cod' },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'pending' },
    // When the money was received (Cash on Delivery: the moment it is delivered). Sales reports count revenue on this date.
    paidAt: { type: Date },
    itemsTotal: { type: Number, required: true, min: 0 },
    shippingFee: { type: Number, required: true, min: 0 },
    // What the coupon took off the products, in taka.
    discount: { type: Number, min: 0, default: 0 },
    couponCode: { type: String },
    // The coupon as it was at that moment. Missing without one, and on older orders.
    coupon: { type: orderCouponSchema, immutable: true },
    // The delivery fee that the coupon saved. Not part of `discount`: shippingFee is 0 then.
    shippingDiscount: { type: Number, min: 0, default: 0 },
    // What the customer wrote for the sellers when ordering. Nothing ever changes it.
    sellerNote: { type: String, maxlength: MAX_NOTE_LENGTH, default: null, immutable: true },
    // Taken off the total for parts that were cancelled before the order was paid.
    cancelledAmount: { type: Number, min: 0, default: 0 },
    // Of what was paid: to be given back for cancelled items, or given back already.
    refundAmount: { type: Number, min: 0, default: 0 },
    total: { type: Number, required: true, min: 0 },
    status: { type: String, enum: ORDER_STATUSES, default: 'placed' },
    statusHistory: { type: [statusEventSchema], default: [] },
    shipment: { type: shipmentSchema },
    fulfillments: { type: [fulfillmentSchema], default: [] },
    cancellations: { type: [cancellationSchema], default: [] },
    returns: { type: [returnSchema], default: [] },
    codVerification: { type: codVerificationSchema },
    // Cancellations (their id) and returns ('return:<id>') whose items still have to be put back in stock (services/inventory.ts).
    pendingRestocks: { type: [String], default: undefined, select: false },
    // Goes up with every change of a part, so that two people never work from the same old state.
    revision: { type: Number },
    // Chosen by the checkout page: sending the same order again finds this one instead of making another.
    requestId: { type: String, select: false },
    // Events the customer still has to be emailed about, written together with the change itself:
    // OrderEvent, FulfillmentEvent or CancellationEvent.
    pendingEmails: { type: [String], default: undefined, select: false },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => {
        ret.id = String(ret._id);
        delete ret._id;
        delete ret.__v;
        delete ret.requestId;
        delete ret.pendingEmails;
        delete ret.pendingRestocks;
        delete ret.revision;
        const parts = (ret.fulfillments as { seller?: unknown; status: FulfillmentStatus }[]) ?? [];
        const key = (seller: unknown) => (seller ? String(seller) : '');
        const gone = new Set(parts.filter((p) => p.status === 'cancelled').map((p) => key(p.seller)));
        const items = ((ret.items as { quantity: number; cancelledQuantity?: number; seller?: unknown; fullPrice?: boolean; campaign?: { campaignId: unknown; name: string; regularPrice: number } }[]) ?? []).map(({ fullPrice: _, campaign, ...i }) => ({
          ...i,
          ...(campaign && { campaign: { id: String(campaign.campaignId), name: campaign.name, regularPrice: campaign.regularPrice } }),
          cancelledQuantity: gone.has(key(i.seller)) ? i.quantity : (i.cancelledQuantity ?? 0),
          returnedQuantity: (i as { returnedQuantity?: number }).returnedQuantity ?? 0,
        }));
        ret.items = items;
        ret.partiallyCancelled = ret.status !== 'cancelled' && items.some((i) => i.cancelledQuantity > 0);
        const shops = new Map((parts as { _id?: unknown; shopName?: string }[]).map((p) => [String(p._id), p.shopName ?? '']));
        ret.fulfillments = parts.map(publicFulfillment);
        ret.cancellations = ((ret.cancellations as CancellationDoc[]) ?? []).map(publicCancellation);
        ret.returns = ((ret.returns as ReturnDoc[]) ?? []).map((r) => publicReturn(r, shops.get(String(r.fulfillment)) ?? ''));
        // What the customer has to do, never the score behind it.
        const cod = ret.codVerification as { state?: CodVerificationState; hold?: boolean } | undefined;
        ret.codVerification = { state: cod?.state ?? 'none', onHold: Boolean(cod?.hold) && ret.status !== 'cancelled' };
        return ret;
      },
    },
  },
);

// "My orders", newest first; admin list by status, newest first.
orderSchema.index({ user: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
// Trending and best sellers: the orders of the last days (services/homepageShelves.ts).
orderSchema.index({ createdAt: -1 });
// Recommendations: the orders a product is in (Frequently Bought Together, Customers Also Bought).
orderSchema.index({ 'items.product': 1 });
// Admin dashboard: orders created, paid or moved along within a date range.
orderSchema.index({ 'statusHistory.at': -1 });
// Seller Center: orders that include a seller's products, newest first.
orderSchema.index({ 'items.seller': 1, createdAt: -1 });
// Campaign reports: the orders with a line bought in a campaign.
orderSchema.index({ 'items.campaign.campaignId': 1 }, { sparse: true });
// The same with one status.
orderSchema.index({ 'fulfillments.seller': 1, 'fulfillments.status': 1, createdAt: -1 });
// Seller analytics: a seller's paid orders by the day they were paid (services/sellerAnalytics.ts).
orderSchema.index({ 'items.seller': 1, paidAt: -1 });

orderSchema.index(
  { user: 1, requestId: 1 },
  { unique: true, partialFilterExpression: { requestId: { $type: 'string' } } },
);
// Admin: the latest cancellations, and the requests that wait for an answer.
orderSchema.index({ 'cancellations.at': -1 });
// COD risk signals: a customer's orders by time (frequency, cancellations); held orders for the admin queue.
orderSchema.index({ 'codVerification.hold': 1, createdAt: -1 }, { partialFilterExpression: { 'codVerification.hold': true } });
orderSchema.index({ 'fulfillments.cancelRequest.status': 1 }, { sparse: true });
// Admin: returns by status, newest first (GET /admin/returns).
orderSchema.index({ 'returns.status': 1, 'returns.at': -1 }, { sparse: true });
// Only the orders, hopefully none, with stock still to be put back.
orderSchema.index({ createdAt: 1 }, { partialFilterExpression: { 'pendingRestocks.0': { $exists: true } } });
// Only the few orders with an email still to be queued.
orderSchema.index({ updatedAt: 1 }, { partialFilterExpression: { 'pendingEmails.0': { $exists: true } } });

// The delivery phone and street are stored encrypted (docs/DATA_ENCRYPTION_MIGRATION.md).
orderSchema.plugin(encryptedFieldsPlugin, { collection: 'orders' });

export default mongoose.model('Order', orderSchema);
