import type { AdminOrderListResponse, OrderCounts, OrderListResponse, OrderResponse, OrderStatus, SaveOrderResponse } from '@shopsphere/shared';
import { randomInt } from 'node:crypto';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { validated } from '../middleware/validateMiddleware.ts';
import Order, { ADMIN_NEXT, NEXT_STATUSES } from '../models/Order.ts';
import Product, { ORDERABLE } from '../models/Product.js';
import User from '../models/User.js';
import { redeemCoupon, releaseCoupon } from '../services/coupons.ts';
import { changeFulfillments, newFulfillments, shopNamesOf } from '../services/fulfillments.ts';
import { recordSale, releaseStock } from '../services/inventory.ts';
import { queueOrderEmails } from '../services/orderNotifications.ts';
import { orderTotals } from '../services/orderTotals.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import { orderJson } from '../utils/modelJson.ts';
import { skipFor } from '../validators/commonValidator.ts';
import {
  confirmPaymentRequest,
  listOrdersRequest,
  myOrdersRequest,
  orderRequest,
  placeOrderRequest,
  updateOrderStatusRequest,
} from '../validators/orderValidator.ts';
import { couponRefused } from './couponController.ts';

// Orders: customers place orders and see only their own; admins list all orders and move
// them along Placed → Shipped → Delivered. Cancelling is in cancellationController.ts. Sellers move their own part along in the
// Seller Center (sellerOrderController.ts). The user always comes from the
// verified JWT (req.user), never from the request body or URL.

type AuthUser = { id: string; role: 'customer' | 'admin' };

const authUser = (req: Request) => (req as Request & { user: AuthUser }).user;

const orderNotFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'Order not found');

// e.g. SS-261210-48213
const newOrderNumber = () => {
  const d = new Date();
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  return `SS-${ymd}-${randomInt(10000, 100000)}`;
};

interface ReservedItem {
  product: mongoose.Types.ObjectId;
  title: string;
  brand: string;
  image: string;
  price: number;
  quantity: number;
  seller?: mongoose.Types.ObjectId;
  /** What was left after taking it. Not saved with the order. */
  stockAfter: number;
}

// POST /api/orders   body: { items: [{ productId, quantity }], addressId, paymentMethod, couponCode?, requestId? }
// Sending the same requestId again (a double click, a retry after a lost answer) returns the order
// that already exists, with 200 instead of 201.
export const placeOrder = async (req: Request, res: Reply<SaveOrderResponse>) => {
  const { body: data } = validated(req, placeOrderRequest);
  const { id: userId } = authUser(req);
  const existingOrder = async () =>
    data.requestId ? Order.findOne({ user: userId, requestId: data.requestId }) : null;
  const alreadyPlaced = (order: Parameters<typeof orderJson>[0]) => res.json({ success: true, message: 'Order placed', order: orderJson(order) });

  const earlier = await existingOrder();
  if (earlier) return alreadyPlaced(earlier);

  // The address must be one of the customer's own saved addresses.
  const user = await User.findById(userId).select('addresses');
  const address = (user?.addresses as unknown as mongoose.Types.DocumentArray<Record<string, string>> | undefined)?.id(
    data.addressId,
  );
  if (!address) return validationError(res, { addressId: 'Please choose one of your saved addresses' });

  // Take each item out of stock atomically (only if enough is left). If any item fails,
  // put back what was already taken, so stock never goes wrong or negative.
  const reserved: ReservedItem[] = [];
  for (const { productId, quantity } of data.items) {
    const product = await Product.findOneAndUpdate(
      { _id: productId, stock: { $gte: quantity }, ...ORDERABLE },
      { $inc: { stock: -quantity, sold: quantity } },
      { returnDocument: 'after' },
    );
    if (!product) {
      await releaseStock(reserved);
      // The same request, sent twice at once, may just have taken the last one.
      const twin = await existingOrder();
      if (twin) return alreadyPlaced(twin);
      const current = await Product.findOne({ _id: productId, ...ORDERABLE }).select('title stock').lean();
      const message = !current
        ? 'A product in your cart is no longer available. Please remove it and try again.'
        : current.stock > 0
          ? `Only ${current.stock} left of “${current.title}”. Please lower the quantity.`
          : `“${current.title}” is out of stock. Please remove it from your cart.`;
      return fail(res, 409, 'PRODUCT_UNAVAILABLE', message, { productId });
    }
    reserved.push({
      product: product._id,
      title: product.title,
      brand: product.brand,
      image: product.image ?? '',
      price: product.price,
      quantity,
      stockAfter: product.stock,
      ...(product.seller ? { seller: product.seller } : {}),
    });
  }

  const itemsTotal = reserved.reduce((sum, i) => sum + i.price * i.quantity, 0);
  const now = new Date();
  // Known before the order is saved, so the coupon can note which order it was used for.
  const orderId = new mongoose.Types.ObjectId();

  let discount = 0;
  if (data.couponCode) {
    const redeemed = await redeemCoupon(data.couponCode, userId, itemsTotal, orderId);
    if (redeemed.problem) {
      await releaseStock(reserved);
      // Used a moment ago by this same request, sent twice at once? Then its order is about to appear.
      for (let i = 0; data.requestId && redeemed.problem.code === 'COUPON_USED' && i < 10; i++) {
        const twin = await existingOrder();
        if (twin) return alreadyPlaced(twin);
        await new Promise((r) => setTimeout(r, 50));
      }
      return couponRefused(res, redeemed.problem);
    }
    discount = redeemed.discount;
  }

  try {
    const fulfillments = newFulfillments({
      items: reserved,
      discount,
      customer: userId,
      shopNames: await shopNamesOf(reserved.map((i) => i.seller)),
    });
    let order;
    // The order number is random; on the rare clash, try another one.
    for (let attempt = 0; ; attempt++) {
      try {
        order = await Order.create({
          _id: orderId,
          orderNumber: newOrderNumber(),
          user: userId,
          items: reserved.map(({ stockAfter: _, ...item }) => item),
          shippingAddress: {
            fullName: address.fullName,
            phone: address.phone,
            street: address.street,
            city: address.city,
            state: address.state,
            postalCode: address.postalCode,
            country: address.country,
          },
          paymentMethod: data.paymentMethod,
          ...orderTotals(itemsTotal, discount),
          ...(data.couponCode && { couponCode: data.couponCode }),
          status: 'placed',
          statusHistory: [{ status: 'placed', at: now }],
          fulfillments,
          ...(data.requestId && { requestId: data.requestId }),
          pendingEmails: ['placed'],
        });
        break;
      } catch (err) {
        const { code, keyPattern } = err as { code?: number; keyPattern?: Record<string, unknown> };
        if (code !== 11000 || keyPattern?.requestId || attempt >= 4) throw err;
      }
    }
    // In the background: the customer doesn't wait for the list of stock movements or the confirmation email.
    void recordSale({ _id: order._id, orderNumber: order.orderNumber, items: reserved });
    void queueOrderEmails(order._id);
    res.status(201).json({ success: true, message: 'Order placed', order: orderJson(order) });
  } catch (err) {
    await releaseStock(reserved);
    if (data.couponCode) await releaseCoupon(data.couponCode, orderId);
    const twin = (err as { code?: number }).code === 11000 ? await existingOrder() : null;
    if (twin) return alreadyPlaced(twin);
    throw err;
  }
};

// GET /api/orders/my-orders?page=1&limit=10   (newest first)
export const getMyOrders = async (req: Request, res: Reply<OrderListResponse>) => {
  const { id: userId } = authUser(req);
  const { page, limit } = validated(req, myOrdersRequest).query;
  const filter = { user: userId };

  const [orders, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip(skipFor({ page, limit })).limit(limit),
    Order.countDocuments(filter),
  ]);

  res.json({ success: true, orders: orders.map(orderJson), total, page, pages: Math.ceil(total / limit) });
};

// GET /api/orders/:id   Customers get only their own orders; admins can open any.
export const getOrderById = async (req: Request, res: Reply<OrderResponse>) => {
  const { id } = validated(req, orderRequest).params;
  const { id: userId, role } = authUser(req);
  // Someone else's order answers exactly like a missing one, so ids can't be probed.
  const order = await Order.findOne(role === 'admin' ? { _id: id } : { _id: id, user: userId });
  if (!order) return orderNotFound(res);

  res.json({ success: true, order: orderJson(order) });
};

// ---------- Admin ----------

// GET /api/orders?status=placed&page=1&limit=20   (admin)
export const getAllOrders = async (req: Request, res: Reply<AdminOrderListResponse>) => {
  const { status, page, limit } = validated(req, listOrdersRequest).query;
  const filter = status ? { status } : {};

  const [orders, total, counts] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip(skipFor({ page, limit })).limit(limit).populate('user', 'name email'),
    Order.countDocuments(filter),
    Order.aggregate<{ _id: OrderStatus; count: number }>([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
  ]);

  res.json({
    success: true,
    orders: orders.map(orderJson),
    total,
    page,
    pages: Math.ceil(total / limit),
    counts: Object.fromEntries(counts.map((c) => [c._id, c.count])) as OrderCounts,
  });
};

// PATCH /api/orders/:id/status   body: { status, shipment?, fulfillmentId? }   (admin)
// shipment: { courier, trackingNumber, trackingUrl, estimatedDelivery }, all optional, when marking as shipped
// Without fulfillmentId, every part of the order that isn't that far yet moves along.
export const updateOrderStatus = async (req: Request, res: Reply<SaveOrderResponse>) => {
  const { params, body } = validated(req, updateOrderStatusRequest);
  const { status: to, shipment, fulfillmentId } = body;
  const by = { id: authUser(req).id, role: 'admin' as const };

  const result = await changeFulfillments(params.id, (order) => {
    const part = fulfillmentId && order.fulfillments.find((f) => String(f._id) === fulfillmentId);
    if (fulfillmentId && !part) return null;
    const [from, next]: [string, OrderStatus[]] = part
      ? [part.status, ADMIN_NEXT[part.status]]
      : [order.status, NEXT_STATUSES[order.status]];
    if (to === 'placed' || !next.includes(to)) {
      const now = from.replaceAll('_', ' ');
      return {
        refused: next.length
          ? `A ${now} order can only be moved to: ${next.join(' or ')}`
          : `This order is already ${now} and can’t be changed`,
      };
    }
    const parts = part ? [part] : order.fulfillments.filter((f) => ADMIN_NEXT[f.status].includes(to));
    return { parts, to, by, shipment, wholeOrder: !part };
  });
  if ('problem' in result) {
    return result.problem === 'not_found' ? orderNotFound(res) : validationError(res, { status: result.message }, 409);
  }

  const order = await Order.findById(result.orderId).populate('user', 'name email');
  if (!order) return orderNotFound(res);
  res.json({ success: true, message: `${fulfillmentId ? 'Package' : 'Order'} marked as ${to}`, order: orderJson(order) });
};

// PATCH /api/orders/:id/payment   body: { status: 'paid' }   (admin)
// For an order whose sellers delivered it themselves: the cash arrived. Sellers can't say so, because
// sales figures and reviews count paid orders only.
export const confirmPayment = async (req: Request, res: Reply<SaveOrderResponse>) => {
  const { id } = validated(req, confirmPaymentRequest).params;
  const order = await Order.findOneAndUpdate(
    { _id: id, status: 'delivered', paymentMethod: 'cod', paymentStatus: 'pending' },
    { $set: { paymentStatus: 'paid', paidAt: new Date() }, $push: { pendingEmails: 'paid' } },
    { returnDocument: 'after' },
  ).populate('user', 'name email');
  if (!order) {
    const current = await Order.findById(id).select('paymentStatus').lean();
    if (!current) return orderNotFound(res);
    const message =
      current.paymentStatus === 'pending'
        ? 'The payment can be confirmed once the whole order is delivered'
        : `This order is already ${current.paymentStatus}`;
    return validationError(res, { status: message }, 409);
  }
  void queueOrderEmails(order._id);
  res.json({ success: true, message: 'Payment confirmed', order: orderJson(order) });
};
