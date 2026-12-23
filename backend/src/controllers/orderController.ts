import type { AdminOrderListResponse, OrderCounts, OrderListResponse, OrderResponse, OrderStatus, SaveOrderResponse } from '@shopsphere/shared';
import { randomInt } from 'node:crypto';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { validated } from '../middleware/validateMiddleware.ts';
import Order, { ADMIN_NEXT, NEXT_STATUSES } from '../models/Order.ts';
import Product, { ORDERABLE } from '../models/Product.js';
import User from '../models/User.js';
import { clearRecommendationCache } from '../services/recommendations.ts';
import { audit } from '../services/auditLog.ts';
import { couponSnapshot, redeemCoupon, releaseCoupon } from '../services/coupons.ts';
import { assessForCheckout, fieldsForAction, recordCheckoutAssessment } from '../services/codRisk/codRiskRecords.service.ts';
import { commissionRatesFor } from '../services/commission.ts';
import { changeFulfillments, newFulfillments, shopNamesOf } from '../services/fulfillments.ts';
import { recordSale, releaseStock as releaseProductStock } from '../services/inventory.ts';
import { campaignPriceOf, clearCampaignPrices, holdCampaignUnits, liveCampaignLines, releaseCampaignUnits } from '../services/campaignPricing.ts';
import { queueOrderEmails } from '../services/orderNotifications.ts';
import { takeFromCart } from '../services/cart.ts';
import { productsChanged } from '../services/productEvents.ts';
import { orderTotals, sumOf, valuesOf } from '../services/orderTotals.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import { orderJson } from '../utils/modelJson.ts';
import { together } from '../utils/transaction.ts';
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
  /** For the coupon. Not saved either. */
  categoryId: string | null;
  /** Bought at a campaign price (docs/CAMPAIGNS.md). */
  campaign?: { campaignId: mongoose.Types.ObjectId; campaignProduct: mongoose.Types.ObjectId; name: string; regularPrice: number };
}

// POST /api/v1/orders   body: { items: [{ productId, quantity }], addressId, paymentMethod, couponCode?,
//   sellerNote?, expectedTotal?, requestId? }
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
  // A running campaign sets the price: read from the database now, never from the request. Its campaign stock
  // and the account's limit are taken the same way (services/campaignPricing.ts).
  const campaignLines = await liveCampaignLines(data.items.map((i) => i.productId));
  const reserved: ReservedItem[] = [];
  const releaseStock = (items: ReservedItem[]) =>
    Promise.all([
      releaseProductStock(items),
      releaseCampaignUnits(
        userId,
        items.flatMap((i) => (i.campaign ? [{ campaignProduct: i.campaign.campaignProduct, quantity: i.quantity }] : [])),
      ),
    ]);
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
    // The campaign price, if its campaign still runs and has units for this order.
    let price = product.price;
    let campaign: ReservedItem['campaign'];
    const line = campaignLines.get(String(product._id));
    const campaignPrice = line ? campaignPriceOf(product.price, line.discountType, line.discountValue) : product.price;
    if (line && campaignPrice < product.price) {
      const problem = await holdCampaignUnits(line, userId, quantity);
      // Some left, or some allowed, but fewer than asked: the customer decides. None at all: the regular price
      // (the total changes, so the checkout page shows it before the order goes through).
      const left = problem ? (problem.kind === 'stock' ? problem.remaining : problem.allowance) : 0;
      if (problem && left > 0) {
        await releaseProductStock([{ product: product._id, quantity }]);
        await releaseStock(reserved);
        const offer = `the ${line.name} price`;
        return problem.kind === 'stock'
          ? fail(res, 409, 'CAMPAIGN_STOCK', `Only ${left} of “${product.title}” left at ${offer}. Please lower the quantity.`, { productId })
          : fail(res, 409, 'CAMPAIGN_LIMIT', `You can buy ${left} more of “${product.title}” at ${offer}. Please lower the quantity.`, { productId });
      }
      if (!problem) {
        price = campaignPrice;
        campaign = { campaignId: line.campaignDbId, campaignProduct: line.campaignProductDbId, name: line.name, regularPrice: product.price };
      }
    }
    reserved.push({
      product: product._id,
      title: product.title,
      brand: product.brand,
      image: product.image ?? '',
      price,
      quantity,
      ...(campaign && { campaign }),
      categoryId: product.categoryId ? String(product.categoryId) : null,
      stockAfter: product.stock,
      ...(product.seller ? { seller: product.seller } : {}),
    });
  }

  const lines = valuesOf(reserved.map((i) => ({ ...i, productId: String(i.product), sellerId: i.seller ? String(i.seller) : null })));
  const itemsTotal = sumOf(lines);
  const now = new Date();
  // Known before the order is saved, so the coupon can note which order it was used for.
  const orderId = new mongoose.Types.ObjectId();
  const { couponCode } = data;
  const [shopNames, commissionRates, codRisk] = await Promise.all([
    shopNamesOf(reserved.map((i) => i.seller)),
    commissionRatesFor(reserved.map((i) => i.seller)),
    // Cash on delivery checks (docs/COD_RISK.md): decided before the order exists, so it is held from its first moment.
    data.paymentMethod === 'cod'
      ? assessForCheckout({ orderId, customerId: userId, phone: address.phone, address: { street: address.street, city: address.city, postalCode: address.postalCode }, total: itemsTotal, at: now })
      : Promise.resolve(null),
  ]);

  // The coupon is used and the order saved together, or neither. Without a transaction the coupon goes first
  // and is given back when the rest fails.
  const save = async (session?: mongoose.ClientSession) => {
    const coupon = couponCode ? await redeemCoupon(couponCode, userId, lines, orderId, session) : null;
    if (coupon?.problem) return { problem: coupon.problem };
    try {
      const totals = orderTotals(itemsTotal, coupon ?? {});
      if (data.expectedTotal !== undefined && Math.abs(data.expectedTotal - totals.total) >= 0.01) {
        if (couponCode) await releaseCoupon(couponCode, orderId, session);
        return { changed: true };
      }
      const items = reserved.map(({ stockAfter: _, categoryId: __, ...item }) => ({
        ...item,
        ...(coupon && !coupon.covered.has(String(item.product)) && { fullPrice: true }),
      }));
      const fields = {
        _id: orderId,
        orderNumber: newOrderNumber(),
        user: userId,
        items,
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
        ...totals,
        ...(coupon && { couponCode, coupon: couponSnapshot(coupon) }),
        sellerNote: data.sellerNote ?? null,
        status: 'placed' as const,
        statusHistory: [{ status: 'placed' as const, at: now }],
        fulfillments: newFulfillments({ items, discount: totals.discount, customer: userId, shopNames, commissionRates }),
        ...(data.requestId && { requestId: data.requestId }),
        ...(codRisk && { codVerification: { ...fieldsForAction(codRisk.action), updatedAt: now } }),
        pendingEmails: ['placed'],
      };
      const [order] = await Order.create([fields], { session });
      return { order };
    } catch (err) {
      if (couponCode && !session) await releaseCoupon(couponCode, orderId);
      throw err;
    }
  };

  try {
    let saved;
    for (let attempt = 0; ; attempt++) {
      try {
        saved = couponCode ? await together(save) : await save();
        break;
      } catch (err) {
        // The random order number is taken, or another order of this customer just used the coupon: once more.
        const { code, keyPattern } = err as { code?: number; keyPattern?: Record<string, unknown> };
        if (code !== 11000 || keyPattern?.requestId || attempt >= 4) throw err;
      }
    }

    if (saved.problem) {
      await releaseStock(reserved);
      // Used a moment ago by this same request, sent twice at once? Then its order is about to appear.
      const maybeTwin = data.requestId && ['COUPON_USED', 'COUPON_USED_UP', 'COUPON_NOT_ELIGIBLE'].includes(saved.problem.code);
      for (let i = 0; maybeTwin && i < 10; i++) {
        const twin = await existingOrder();
        if (twin) return alreadyPlaced(twin);
        await new Promise((r) => setTimeout(r, 50));
      }
      return couponRefused(res, saved.problem);
    }
    if (!saved.order) {
      await releaseStock(reserved);
      return fail(res, 409, 'PRICE_CHANGED', 'Some prices have changed since you opened this page. Please check the new total and place the order again.', {
        prices: reserved.map((i) => ({ productId: String(i.product), price: i.price })),
      });
    }

    const { order } = saved;
    if (codRisk) await recordCheckoutAssessment({ _id: order._id, orderNumber: order.orderNumber, total: order.total, user: order.user }, codRisk);
    // Amounts and the order number only: no address, phone or payment details.
    audit(req, {
      action: 'order.placed',
      category: 'business',
      description: `Order ${order.orderNumber} placed`,
      resourceType: 'order',
      resourceId: order._id,
      metadata: { orderNumber: order.orderNumber, items: reserved.length, total: order.total, paymentMethod: order.paymentMethod },
    });
    // In the background: the customer doesn't wait for the list of stock movements or the confirmation email.
    void recordSale({ _id: order._id, orderNumber: order.orderNumber, items: reserved });
    void queueOrderEmails(order._id);
    // Out of the cart first: the buyer isn't told that what they just bought runs low.
    const bought = reserved.map((i) => i.product);
    void takeFromCart(userId, bought).then(() => productsChanged(bought));
    if (reserved.some((i) => i.campaign)) clearCampaignPrices();
    // New co-purchases: recommendations are worked out again.
    clearRecommendationCache();
    res.status(201).json({ success: true, message: 'Order placed', order: orderJson(order) });
  } catch (err) {
    await releaseStock(reserved);
    const twin = (err as { code?: number }).code === 11000 ? await existingOrder() : null;
    if (twin) return alreadyPlaced(twin);
    throw err;
  }
};

// GET /api/v1/orders/my-orders?page=1&limit=10   (newest first)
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

// GET /api/v1/orders/:id   Customers get only their own orders; admins can open any.
export const getOrderById = async (req: Request, res: Reply<OrderResponse>) => {
  const { id } = validated(req, orderRequest).params;
  const { id: userId, role } = authUser(req);
  // Someone else's order answers exactly like a missing one, so ids can't be probed.
  // Admins also get the customer's name and email, as in their order list.
  const order =
    role === 'admin'
      ? await Order.findById(id).populate('user', 'name email')
      : await Order.findOne({ _id: id, user: userId });
  if (!order) return orderNotFound(res);

  res.json({ success: true, order: orderJson(order) });
};

// ---------- Admin ----------

// GET /api/v1/orders?status=placed&page=1&limit=20   (admin)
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

// PATCH /api/v1/orders/:id/status   body: { status, shipment?, note?, fulfillmentId? }   (admin)
// shipment: { courier, trackingNumber, trackingUrl, estimatedDelivery }, all optional, when marking as shipped
// Without fulfillmentId, every part of the order that isn't that far yet moves along.
export const updateOrderStatus = async (req: Request, res: Reply<SaveOrderResponse>) => {
  const { params, body } = validated(req, updateOrderStatusRequest);
  const { status: to, shipment, note, failureReason, fulfillmentId } = body;
  const by = { id: authUser(req).id, role: 'admin' as const };

  const result = await changeFulfillments(params.id, (order) => {
    const part = fulfillmentId && order.fulfillments.find((f) => String(f._id) === fulfillmentId);
    if (fulfillmentId && !part) return null;
    const [from, next]: [string, readonly string[]] = part
      ? [part.status, ADMIN_NEXT[part.status]]
      : [order.status, NEXT_STATUSES[order.status]];
    if (to === 'placed' || !next.includes(to)) {
      const now = from.replaceAll('_', ' ');
      return {
        refused: next.length
          ? `A ${now} order can only be moved to: ${next.join(' or ').replaceAll('_', ' ')}`
          : `This order is already ${now} and can’t be changed`,
      };
    }
    // A parcel that couldn't be handed over is sent again by itself, never along with the rest.
    const parts = part ? [part] : order.fulfillments.filter((f) => f.status !== 'delivery_failed' && ADMIN_NEXT[f.status].includes(to));
    if (!parts.length) return { refused: 'The delivery failed. Send the parcel again or cancel it.' };
    return { parts, to, by, shipment, note, failureReason, wholeOrder: !part };
  });
  if ('problem' in result) {
    return result.problem === 'not_found' ? orderNotFound(res) : validationError(res, { status: result.message }, 409);
  }

  const order = await Order.findById(result.orderId).populate('user', 'name email');
  if (!order) return orderNotFound(res);
  audit(req, {
    action: 'order.status_updated',
    category: 'business',
    description: `${fulfillmentId ? 'Package of order' : 'Order'} ${order.orderNumber} marked as ${to.replaceAll('_', ' ')}`,
    resourceType: 'order',
    resourceId: order._id,
    metadata: { orderNumber: order.orderNumber, status: to, wholeOrder: !fulfillmentId, byRole: 'admin' },
  });
  res.json({ success: true, message: `${fulfillmentId ? 'Package' : 'Order'} marked as ${to.replaceAll('_', ' ')}`, order: orderJson(order) });
};

// PATCH /api/v1/orders/:id/payment   body: { status: 'paid' }   (admin)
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
  audit(req, {
    action: 'order.payment_updated',
    category: 'business',
    description: `Cash payment for order ${order.orderNumber} confirmed`,
    resourceType: 'order',
    resourceId: order._id,
    metadata: { orderNumber: order.orderNumber, paymentStatus: 'paid', paymentMethod: 'cod', total: order.total },
  });
  void queueOrderEmails(order._id);
  res.json({ success: true, message: 'Payment confirmed', order: orderJson(order) });
};
