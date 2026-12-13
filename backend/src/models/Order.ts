import type { OrderStatus, PaymentMethod, PaymentStatus } from '@shopsphere/shared';
import mongoose from 'mongoose';

export const ORDER_STATUSES = ['placed', 'shipped', 'delivered', 'cancelled'] as const satisfies readonly OrderStatus[];

// Which status may follow which. Delivered and cancelled are final.
// Only admins change status (customers can't), and only along these steps.
export const NEXT_STATUSES: Record<OrderStatus, OrderStatus[]> = {
  placed: ['shipped', 'cancelled'],
  shipped: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

/** Only cash on delivery for now: card / bKash / Nagad need a payment gateway first. */
export const PAYMENT_METHODS = ['cod'] as const satisfies readonly PaymentMethod[];
const PAYMENT_STATUSES = ['pending', 'paid', 'refunded'] as const satisfies readonly PaymentStatus[];

/** What the customer is emailed about (services/orderNotifications.ts). */
export const ORDER_EVENTS = ['placed', 'shipped', 'delivered', 'cancelled', 'paid'] as const;
export type OrderEvent = (typeof ORDER_EVENTS)[number];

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

// How a shipped order travels. Every field is optional: only what the admin knows is filled in.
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
    total: { type: Number, required: true, min: 0 },
    status: { type: String, enum: ORDER_STATUSES, default: 'placed' },
    statusHistory: { type: [statusEventSchema], default: [] },
    shipment: { type: shipmentSchema },
    // Chosen by the checkout page: sending the same order again finds this one instead of making another.
    requestId: { type: String, select: false },
    // Events the customer still has to be emailed about, written together with the change itself.
    pendingEmails: { type: [{ type: String, enum: ORDER_EVENTS }], default: undefined, select: false },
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

orderSchema.index(
  { user: 1, requestId: 1 },
  { unique: true, partialFilterExpression: { requestId: { $type: 'string' } } },
);
// Only the few orders with an email still to be queued.
orderSchema.index({ updatedAt: 1 }, { partialFilterExpression: { 'pendingEmails.0': { $exists: true } } });

export default mongoose.model('Order', orderSchema);
