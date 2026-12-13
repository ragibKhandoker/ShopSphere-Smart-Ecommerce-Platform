import type {
  OrderCounts,
  OrderStatus,
  PaymentStatus,
  SellerInfoResponse,
  SellerOrder,
  SellerOrderListResponse,
  SellerOverviewResponse,
  SellerProductListResponse,
  SellerProductResponse,
  StockFilter,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import Order, { ORDER_STATUSES } from '../models/Order.ts';
import Product from '../models/Product.js';
import User from '../models/User.js';
import { fail, validationError, type BeforeJson, type Reply } from '../utils/apiResponse.ts';
import { productJson } from '../utils/modelJson.ts';
import { sellerResponse, shopNameTaken } from './authController.ts';
import { pageParams, pickOption, validateShop } from '../validators/sellerValidator.ts';

// Seller Center: a seller's own shop, products and the orders that include their products.
// The seller always comes from the verified JWT; nothing here can reach another seller's data.

const LOW_STOCK = 5;
const STOCK_FILTERS = ['all', 'in_stock', 'low_stock', 'out_of_stock', 'hidden'] as const satisfies readonly StockFilter[];

type AuthUser = { id: string; role: string };
const sellerId = (req: Request) => new mongoose.Types.ObjectId((req as Request & { user: AuthUser }).user.id);

const badQuery = (res: Response, message: string) => fail(res, 400, 'INVALID_QUERY', message);
const sellerNotFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'Seller account not found');

interface SellerDoc {
  _id: mongoose.Types.ObjectId;
  name: string;
  seller?: Parameters<typeof sellerResponse>[0];
}

const loadSeller = async (req: Request) =>
  (await User.findById(sellerId(req)).select('name seller').lean()) as SellerDoc | null;

interface OrderRow {
  _id: mongoose.Types.ObjectId;
  orderNumber: string;
  createdAt: Date;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  shippingAddress?: { city?: string };
  user?: { name?: string } | null;
  items: { product: mongoose.Types.ObjectId; title: string; image: string; price: number; quantity: number; seller?: mongoose.Types.ObjectId }[];
}

// Only this seller's lines of the order, and only what they need to fulfil it (no customer contact details).
const sellerOrder = (o: OrderRow, me: mongoose.Types.ObjectId): BeforeJson<SellerOrder> => {
  const items = o.items
    .filter((i) => i.seller && i.seller.equals(me))
    .map((i) => ({ productId: String(i.product), title: i.title, image: i.image, price: i.price, quantity: i.quantity }));
  return {
    id: String(o._id),
    orderNumber: o.orderNumber,
    createdAt: o.createdAt,
    status: o.status,
    paymentStatus: o.paymentStatus,
    customerName: o.user?.name ?? 'Deleted account',
    city: o.shippingAddress?.city ?? '',
    items,
    subtotal: items.reduce((sum, i) => sum + i.price * i.quantity, 0),
  };
};

const findSellerOrders = (filter: Record<string, unknown>) =>
  Order.find(filter)
    .sort({ createdAt: -1 })
    .select('orderNumber createdAt status paymentStatus shippingAddress.city user items')
    .populate('user', 'name');

// GET /api/seller/overview
export const getOverview = async (req: Request, res: Reply<SellerOverviewResponse>) => {
  const me = sellerId(req);
  const user = await loadSeller(req);
  if (!user?.seller) return sellerNotFound(res);

  const [productStats, salesStats, recent, lowStock] = await Promise.all([
    Product.aggregate([
      { $match: { seller: me } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          live: {
            $sum: { $cond: [{ $and: [{ $ne: ['$isActive', false] }, { $not: [{ $in: ['$status', ['draft', 'archived']] }] }] }, 1, 0] },
          },
          outOfStock: { $sum: { $cond: [{ $lte: ['$stock', 0] }, 1, 0] } },
          lowStock: { $sum: { $cond: [{ $and: [{ $gt: ['$stock', 0] }, { $lte: ['$stock', LOW_STOCK] }] }, 1, 0] } },
        },
      },
    ]),
    Order.aggregate([
      { $match: { 'items.seller': me } },
      { $unwind: '$items' },
      { $match: { 'items.seller': me } },
      {
        $group: {
          _id: '$_id',
          status: { $first: '$status' },
          paid: { $first: { $eq: ['$paymentStatus', 'paid'] } },
          units: { $sum: '$items.quantity' },
          amount: { $sum: { $multiply: ['$items.price', '$items.quantity'] } },
        },
      },
      {
        $group: {
          _id: null,
          orders: { $sum: 1 },
          pending: { $sum: { $cond: [{ $in: ['$status', ['placed', 'shipped']] }, 1, 0] } },
          unitsSold: { $sum: { $cond: [{ $ne: ['$status', 'cancelled'] }, '$units', 0] } },
          revenue: { $sum: { $cond: ['$paid', '$amount', 0] } },
        },
      },
    ]),
    findSellerOrders({ 'items.seller': me }).limit(5).lean(),
    Product.find({ seller: me, stock: { $lte: LOW_STOCK } })
      .sort({ stock: 1 })
      .limit(5)
      .select('title image stock price')
      .lean(),
  ]);

  const p = productStats[0] ?? { total: 0, live: 0, outOfStock: 0, lowStock: 0 };
  const s = salesStats[0] ?? { orders: 0, pending: 0, unitsSold: 0, revenue: 0 };

  res.json({
    success: true,
    seller: sellerResponse(user.seller),
    stats: {
      products: p.total,
      liveProducts: p.live,
      outOfStock: p.outOfStock,
      lowStock: p.lowStock,
      orders: s.orders,
      pendingOrders: s.pending,
      unitsSold: s.unitsSold,
      revenue: Math.round(s.revenue * 100) / 100,
    },
    recentOrders: (recent as unknown as OrderRow[]).map((o) => sellerOrder(o, me)),
    lowStock: lowStock.map((x) => ({ id: String(x._id), title: x.title, image: x.image ?? '', stock: x.stock, price: x.price })),
  });
};

// GET /api/seller/products?search=&stock=all|in_stock|low_stock|out_of_stock|hidden&page=&limit=
export const getMyProducts = async (req: Request, res: Reply<SellerProductListResponse>) => {
  const stock = pickOption<StockFilter>(req.query.stock, STOCK_FILTERS, 'all');
  if (!stock) return badQuery(res, `stock must be one of: ${STOCK_FILTERS.join(', ')}`);
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 80) : '';
  const { limit, page, skip } = pageParams(req.query, 12);

  const me = sellerId(req);
  const filter: Record<string, unknown> = { seller: me };
  if (search) {
    const re = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ title: re }, { brand: re }];
  }
  if (stock === 'in_stock') filter.stock = { $gt: LOW_STOCK };
  if (stock === 'low_stock') filter.stock = { $gt: 0, $lte: LOW_STOCK };
  if (stock === 'out_of_stock') filter.stock = { $lte: 0 };
  if (stock === 'hidden') filter.isActive = false;

  const [products, total] = await Promise.all([
    Product.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
    Product.countDocuments(filter),
  ]);
  res.json({ success: true, products: products.map(productJson), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
};

// GET /api/seller/products/:id   (to fill the edit form; own products only)
export const getMyProduct = async (req: Request, res: Reply<SellerProductResponse>) => {
  const id = String(req.params.id);
  const product = mongoose.isValidObjectId(id) ? await Product.findOne({ _id: id, seller: sellerId(req) }) : null;
  if (!product) return fail(res, 404, 'PRODUCT_NOT_FOUND', 'Product not found');
  res.json({ success: true, product: productJson(product) });
};

// GET /api/seller/orders?status=&page=&limit=
export const getMyOrders = async (req: Request, res: Reply<SellerOrderListResponse>) => {
  const status = pickOption<OrderStatus | 'all'>(req.query.status, ['all', ...ORDER_STATUSES], 'all');
  if (!status) return badQuery(res, `status must be one of: all, ${ORDER_STATUSES.join(', ')}`);
  const { limit, page, skip } = pageParams(req.query, 10);

  const me = sellerId(req);
  const filter: Record<string, unknown> = { 'items.seller': me, ...(status !== 'all' && { status }) };
  const [orders, total, counts] = await Promise.all([
    findSellerOrders(filter).skip(skip).limit(limit).lean(),
    Order.countDocuments(filter),
    Order.aggregate([{ $match: { 'items.seller': me } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);

  res.json({
    success: true,
    orders: (orders as unknown as OrderRow[]).map((o) => sellerOrder(o, me)),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    counts: Object.fromEntries(counts.map((c: { _id: string; n: number }) => [c._id, c.n])) as OrderCounts,
  });
};

// PUT /api/seller/shop   body: { shopName, businessType, description }
export const updateShop = async (req: Request, res: Reply<SellerInfoResponse>) => {
  const { data, errors } = validateShop(req.body);
  if (Object.keys(errors).length) return validationError(res, errors);

  const me = sellerId(req);
  if (await User.exists({ _id: { $ne: me }, 'seller.slug': data.slug })) return shopNameTaken(res);

  const current = (await User.findOne({ _id: me, role: 'seller' }).select('seller.status').lean()) as SellerDoc | null;
  if (!current?.seller) return sellerNotFound(res);
  // A rejected seller who fixes their details applies again: back to the admin's review list.
  const reapply = current.seller.status === 'rejected';

  try {
    const user = (await User.findOneAndUpdate(
      { _id: me, role: 'seller' },
      {
        $set: {
          'seller.shopName': data.shopName,
          'seller.slug': data.slug,
          'seller.businessType': data.businessType,
          'seller.description': data.description,
          ...(reapply && { 'seller.status': 'pending', 'seller.statusReason': '', 'seller.appliedAt': new Date() }),
        },
      },
      { returnDocument: 'after', runValidators: true },
    )
      .select('seller')
      .lean()) as SellerDoc | null;
    if (!user?.seller) return sellerNotFound(res);
    res.json({
      success: true,
      message: reapply ? 'Shop details saved and sent for review again' : 'Shop details saved',
      seller: sellerResponse(user.seller),
    });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return shopNameTaken(res);
    throw err;
  }
};
