import type { AssistantEligibilityPackage, AssistantOrderSummary, AssistantPackage, FulfillmentStatus, OrderStatus } from '@shopsphere/shared';
import { z } from 'zod';
import Order, { CUSTOMER_CAN_ASK, CUSTOMER_CAN_CANCEL, customerOption, returnUntilOf, returnWindowDays } from '../../../models/Order.ts';
import { OBJECT_ID_RE } from '../../../validators/commonValidator.ts';
import type { FulfillmentRecord, OrderRecord } from '../../fulfillments.ts';
import { returnableOf } from '../../returns.ts';
import { defineTool, ToolError, type CustomerContext } from './registry.ts';

// The signed-in customer's own orders (docs/AI_TOOL_BASED_ANSWERS.md). Read-only: these tools say what is possible,
// they never cancel, return, refund or pay for anything; the customer does that themselves on the order page.
//
// Ownership: every query has user = ctx.userId, the account of the verified access token. No argument can name
// another account. Someone else's order answers exactly like one that doesn't exist, so order numbers can't be
// probed. Never returned: the delivery address and phone number, payment details, other people's names.

const SOURCE = 'my_orders';
const ORDER_STATUSES = ['placed', 'shipped', 'delivered', 'cancelled'] as const;

const ORDER_REF = z
  .string()
  .trim()
  .min(3)
  .max(40)
  .regex(/^[A-Za-z0-9-]+$/, 'Use the order number (e.g. SS-261210-48213) or the order id from get_my_orders')
  .describe('The order number shown to the customer (e.g. SS-261210-48213), or the order id from get_my_orders.');

const NOT_FOUND = 'No order with that number was found in this customer’s account. Ask them to check the order number, or list their orders with get_my_orders.';

/** Never the address: these tools have no use for it, and it is personal. */
const PRIVATE_FIELDS = '-shippingAddress -sellerNote -coupon';

type Lean = OrderRecord & { orderNumber: string; createdAt: Date; itemsTotal: number; shippingFee: number; discount?: number; shippingDiscount?: number };

/** The customer's order by its number or id; NOT_FOUND for anyone else's. */
const loadOwnOrder = async (ref: string, ctx: CustomerContext) => {
  const filter = OBJECT_ID_RE.test(ref) ? { _id: ref, user: ctx.userId } : { orderNumber: ref.toUpperCase(), user: ctx.userId };
  const order = (await Order.findOne(filter).select(PRIVATE_FIELDS).lean()) as unknown as Lean | null;
  if (!order) throw new ToolError('NOT_FOUND', NOT_FOUND);
  return order;
};

const words = (s: string) => s.replaceAll('_', ' ');

const summaryOf = (o: Lean): AssistantOrderSummary => ({
  id: String(o._id),
  orderNumber: o.orderNumber,
  status: o.status as OrderStatus,
  placedAt: o.createdAt as unknown as string,
  total: o.total,
  itemCount: o.items.reduce((n, i) => n + i.quantity, 0),
  items: o.items.slice(0, 3).map((i) => i.title),
});

const packageOf = (f: FulfillmentRecord): AssistantPackage => ({
  shopName: f.shopName || 'ShopSphere',
  status: f.status,
  steps: (f.statusHistory ?? []).map((e) => ({ status: e.status as FulfillmentStatus, at: e.at as unknown as string })),
  shipment: f.shipment
    ? {
        ...(f.shipment.courier && { courier: f.shipment.courier }),
        ...(f.shipment.trackingNumber && { trackingNumber: f.shipment.trackingNumber }),
        ...(f.shipment.trackingUrl && { trackingUrl: f.shipment.trackingUrl }),
        ...(f.shipment.estimatedDelivery && { estimatedDelivery: f.shipment.estimatedDelivery }),
      }
    : null,
});

const orderUrl = (o: Lean) => `/my-orders/${String(o._id)}`;

// ---------- get_my_orders ----------

export const getMyOrders = defineTool({
  name: 'get_my_orders',
  description: 'The signed-in customer’s orders, newest first: order number, status, date, total and the first product names.',
  source: SOURCE,
  permission: 'customer',
  input: z.strictObject({
    status: z.enum(ORDER_STATUSES).optional().describe('Only orders with this status.'),
    page: z.number().int().min(1).max(20).default(1),
    limit: z.number().int().min(1).max(10).default(5),
  }),
  run: async ({ status, page, limit }, ctx) => {
    const filter = { user: ctx.userId, ...(status && { status }) };
    const [rows, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).select('orderNumber status createdAt total items.title items.quantity').lean(),
      Order.countDocuments(filter),
    ]);
    const orders = (rows as unknown as Lean[]).map(summaryOf);
    return {
      data: { total, page, pages: Math.ceil(total / limit), orders: orders.map((o) => ({ ...o, url: `/my-orders/${o.id}` })) },
      attachment: { type: 'orders', orders, total },
      references: { orders: orders.map((o) => o.orderNumber) },
    };
  },
});

// ---------- get_my_order_details ----------

export const getMyOrderDetails = defineTool({
  name: 'get_my_order_details',
  description: 'One of the signed-in customer’s orders in detail: items, quantities, prices, totals, payment method and status, and each parcel’s status.',
  source: SOURCE,
  permission: 'customer',
  input: z.strictObject({ order: ORDER_REF }),
  run: async ({ order: ref }, ctx) => {
    const o = await loadOwnOrder(ref, ctx);
    const packages = o.fulfillments.map(packageOf);
    return {
      data: {
        ...summaryOf(o),
        url: orderUrl(o),
        items: o.items.map((i) => ({
          title: i.title,
          quantity: i.quantity,
          unitPriceBDT: i.price,
          cancelled: i.cancelledQuantity ?? 0,
          returned: i.returnedQuantity ?? 0,
        })),
        totals: {
          itemsBDT: o.itemsTotal,
          deliveryFeeBDT: o.shippingFee,
          couponDiscountBDT: o.discount ?? 0,
          totalBDT: o.total,
          refundedOrDueBDT: o.refundAmount ?? 0,
        },
        paymentMethod: o.paymentMethod === 'cod' ? 'Cash on Delivery' : o.paymentMethod,
        paymentStatus: o.paymentStatus,
        packages: packages.map((p) => ({ shop: p.shopName, status: p.status })),
      },
      attachment: {
        type: 'order',
        order: { ...summaryOf(o), packages, paymentMethod: o.paymentMethod === 'cod' ? 'Cash on Delivery' : o.paymentMethod, paymentStatus: o.paymentStatus },
      },
      references: { orders: [o.orderNumber] },
    };
  },
});

// ---------- get_my_order_tracking ----------

export const getMyOrderTracking = defineTool({
  name: 'get_my_order_tracking',
  description: 'Where one of the signed-in customer’s orders is: each parcel’s status with the time of every step, and the courier, tracking number and expected delivery day when known.',
  source: SOURCE,
  permission: 'customer',
  input: z.strictObject({ order: ORDER_REF }),
  run: async ({ order: ref }, ctx) => {
    const o = await loadOwnOrder(ref, ctx);
    const packages = o.fulfillments.map(packageOf);
    return {
      data: {
        orderNumber: o.orderNumber,
        orderStatus: o.status,
        url: orderUrl(o),
        packages: packages.map((p) => ({ shop: p.shopName, status: p.status, history: p.steps, shipment: p.shipment })),
      },
      attachment: { type: 'tracking', orderId: String(o._id), orderNumber: o.orderNumber, status: o.status as OrderStatus, packages },
      references: { orders: [o.orderNumber] },
    };
  },
});

// ---------- get_my_order_cancellation_eligibility ----------

const cancelReason = (f: FulfillmentRecord, option: 'cancel' | 'request' | 'none') => {
  if (option === 'cancel') return 'Nobody has started preparing it yet: the customer can cancel it on the order page.';
  if (option === 'request') return 'The shop is preparing it: the customer can ask the shop to cancel it on the order page; the shop decides.';
  if (f.cancelRequest) return f.cancelRequest.status === 'open' ? 'A cancellation request was already sent and is waiting for the shop.' : `The cancellation request was ${f.cancelRequest.status}.`;
  if (f.status === 'cancelled') return 'Already cancelled.';
  if (f.status === 'delivered') return 'Already delivered: it can’t be cancelled, but it may be returned.';
  if (f.status === 'returned') return 'Already returned.';
  return `It is already ${words(f.status)}, so it can no longer be cancelled.`;
};

export const getMyOrderCancellationEligibility = defineTool({
  name: 'get_my_order_cancellation_eligibility',
  description:
    'Whether one of the signed-in customer’s orders can still be cancelled, parcel by parcel, and how. This only checks: it never cancels anything. ' +
    'If cancelling is possible, tell the customer to do it on the order page.',
  source: SOURCE,
  permission: 'customer',
  input: z.strictObject({ order: ORDER_REF }),
  run: async ({ order: ref }, ctx) => {
    const o = await loadOwnOrder(ref, ctx);
    const packages: AssistantEligibilityPackage[] = o.fulfillments.map((f) => {
      const option = customerOption(f.status, Boolean(f.cancelRequest));
      return { shopName: f.shopName || 'ShopSphere', status: f.status, option, reason: cancelReason(f, option), until: null };
    });
    const eligible = packages.some((p) => p.option !== 'none');
    return {
      data: {
        orderNumber: o.orderNumber,
        orderStatus: o.status,
        canCancelOrAsk: eligible,
        howTo: eligible ? `Open the order at ${orderUrl(o)} and use Cancel order or Request cancellation.` : null,
        rules: { cancelYourselfWhile: CUSTOMER_CAN_CANCEL, askTheShopWhile: CUSTOMER_CAN_ASK },
        packages: packages.map((p) => ({ shop: p.shopName, status: p.status, option: p.option, reason: p.reason })),
        url: orderUrl(o),
      },
      attachment: { type: 'eligibility', kind: 'cancel', orderId: String(o._id), orderNumber: o.orderNumber, eligible, packages },
      references: { orders: [o.orderNumber] },
    };
  },
});

// ---------- get_my_order_return_eligibility ----------

const dayOf = (d: Date) => d.toISOString().slice(0, 10);

export const getMyOrderReturnEligibility = defineTool({
  name: 'get_my_order_return_eligibility',
  description:
    'Whether items of one of the signed-in customer’s orders can still be returned, parcel by parcel, with the last day to ask. This only checks: it never starts a return. ' +
    'If a return is possible, tell the customer to request it on the order page.',
  source: SOURCE,
  permission: 'customer',
  input: z.strictObject({ order: ORDER_REF }),
  run: async ({ order: ref }, ctx) => {
    const o = await loadOwnOrder(ref, ctx);
    const now = new Date();
    const packages: AssistantEligibilityPackage[] = o.fulfillments.map((f) => {
      const base = { shopName: f.shopName || 'ShopSphere', status: f.status };
      if (f.status !== 'delivered') {
        const reason = f.status === 'returned' ? 'Already returned.' : f.status === 'cancelled' ? 'Cancelled, so there is nothing to return.' : `Not delivered yet (${words(f.status)}): returns open once it is delivered.`;
        return { ...base, option: 'none', reason, until: null };
      }
      const until = returnUntilOf(f);
      if (!until || now > until) {
        return { ...base, option: 'none', reason: `The ${returnWindowDays()}-day return window ended${until ? ` on ${dayOf(until)}` : ''}.`, until: until as unknown as string };
      }
      const lines = o.items.filter((i) => String(i.seller ?? '') === String(f.seller ?? ''));
      const left = lines.reduce((n, i) => n + returnableOf(o, i), 0);
      if (!left) return { ...base, option: 'none', reason: 'Everything in it is already returned, cancelled or in an open return request.', until: until as unknown as string };
      return { ...base, option: 'return', reason: `${left} item(s) can be returned until ${dayOf(until)}.`, until: until as unknown as string };
    });
    const eligible = packages.some((p) => p.option === 'return');
    return {
      data: {
        orderNumber: o.orderNumber,
        canReturn: eligible,
        returnWindowDays: returnWindowDays(),
        howTo: eligible ? `Open the order at ${orderUrl(o)} and choose Return items.` : null,
        packages: packages.map((p) => ({ shop: p.shopName, status: p.status, option: p.option, reason: p.reason, lastDay: p.until })),
        openReturns: (o.returns ?? []).filter((r) => r.status === 'requested' || r.status === 'approved').map((r) => ({ status: r.status, items: r.items.length })),
        url: orderUrl(o),
      },
      attachment: { type: 'eligibility', kind: 'return', orderId: String(o._id), orderNumber: o.orderNumber, eligible, packages },
      references: { orders: [o.orderNumber] },
    };
  },
});

export const ORDER_TOOLS = [getMyOrders, getMyOrderDetails, getMyOrderTracking, getMyOrderCancellationEligibility, getMyOrderReturnEligibility];
