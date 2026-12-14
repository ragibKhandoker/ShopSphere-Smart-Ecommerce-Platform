import type { FulfillmentStatus, OrderStatus, PaymentMethod, PaymentStatus, SellerSettableStatus } from '@shopsphere/shared';
import mongoose from 'mongoose';

export const ORDER_STATUSES = ['placed', 'shipped', 'delivered', 'cancelled'] as const satisfies readonly OrderStatus[];

// Which status of a whole order may follow which, for admins. Delivered and cancelled are final.
// The status of the order itself is never set directly: it follows from its parts (services/fulfillments.ts).
export const NEXT_STATUSES: Record<OrderStatus, OrderStatus[]> = {
  placed: ['shipped', 'cancelled'],
  shipped: ['delivered', 'cancelled'],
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
  shipped: ['out_for_delivery', 'delivered'],
  out_for_delivery: ['delivered'],
  delivered: [],
  cancelled: [],
  returned: [],
};
/** A seller can cancel until the parcel is on its way. After that only an admin can. */
export const SELLER_CAN_CANCEL: readonly FulfillmentStatus[] = ['pending', 'confirmed', 'processing', 'packed'];

/** What an admin may change one part to: the steps of NEXT_STATUSES. */
export const ADMIN_NEXT: Record<FulfillmentStatus, Exclude<OrderStatus, 'placed'>[]> = {
  pending: ['shipped', 'cancelled'],
  confirmed: ['shipped', 'cancelled'],
  processing: ['shipped', 'cancelled'],
  packed: ['shipped', 'cancelled'],
  shipped: ['delivered', 'cancelled'],
  out_for_delivery: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
  returned: [],
};

/** Only cash on delivery for now: card / bKash / Nagad need a payment gateway first. */
export const PAYMENT_METHODS = ['cod'] as const satisfies readonly PaymentMethod[];
const PAYMENT_STATUSES = ['pending', 'paid', 'failed', 'refunded'] as const satisfies readonly PaymentStatus[];

/** What the customer is emailed about (services/orderNotifications.ts). */
export type OrderEvent = OrderStatus | 'paid';
/** The same about one part of the order: "packed:<id of the part>". */
export type FulfillmentEvent = `${FulfillmentStatus}:${string}`;

export const FREE_SHIPPING_MIN = 999;
export const SHIPPING_FEE = 60;
export const MAX_ORDER_ITEMS = 20;
export const MAX_ITEM_QTY = 10;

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
    // Who sells it (empty for ShopSphere's own products), so sellers can see their orders.
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false },
);

// Copy of the delivery address at the time of the order.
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
    role: { type: String, enum: ['customer', 'seller', 'admin'], required: true },
    note: { type: String, default: '' },
  },
  { _id: false },
);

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
  shipment: { type: shipmentSchema },
  cancelReason: { type: String },
});

/** The part as customers and admins get it: without who changed it, or the seller's own notes. */
const publicFulfillment = ({ _id, seller, shopName, status, statusHistory, subtotal, shipment, cancelReason }: Record<string, unknown>) => ({
  id: String(_id),
  ...(seller ? { seller } : {}),
  shopName,
  status,
  statusHistory: (statusHistory as { status: string; at: Date }[]).map(({ status, at }) => ({ status, at })),
  subtotal,
  ...(shipment ? { shipment } : {}),
  ...(cancelReason ? { cancelReason } : {}),
});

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
    // Taken off the total for parts that were cancelled before the order was paid.
    cancelledAmount: { type: Number, min: 0, default: 0 },
    total: { type: Number, required: true, min: 0 },
    status: { type: String, enum: ORDER_STATUSES, default: 'placed' },
    statusHistory: { type: [statusEventSchema], default: [] },
    shipment: { type: shipmentSchema },
    fulfillments: { type: [fulfillmentSchema], default: [] },
    // Chosen by the checkout page: sending the same order again finds this one instead of making another.
    requestId: { type: String, select: false },
    // Events the customer still has to be emailed about, written together with the change itself:
    // OrderEvent or FulfillmentEvent.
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
        ret.fulfillments = ((ret.fulfillments as Record<string, unknown>[]) ?? []).map(publicFulfillment);
        return ret;
      },
    },
  },
);

// "My orders", newest first; admin list by status, newest first.
orderSchema.index({ user: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
// Admin dashboard: orders created, paid or moved along within a date range.
orderSchema.index({ 'statusHistory.at': -1 });
// Seller Center: orders that include a seller's products, newest first.
orderSchema.index({ 'items.seller': 1, createdAt: -1 });
// The same with one status.
orderSchema.index({ 'fulfillments.seller': 1, 'fulfillments.status': 1, createdAt: -1 });

orderSchema.index(
  { user: 1, requestId: 1 },
  { unique: true, partialFilterExpression: { requestId: { $type: 'string' } } },
);
// Only the few orders with an email still to be queued.
orderSchema.index({ updatedAt: 1 }, { partialFilterExpression: { 'pendingEmails.0': { $exists: true } } });

export default mongoose.model('Order', orderSchema);
