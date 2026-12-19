import type { InventoryAlert, InventoryAlertProduct, InventoryAlertSummary, InventoryAlertType } from '@shopsphere/shared';
import mongoose from 'mongoose';
import Notification from '../models/Notification.ts';
import Product, { DEFAULT_LOW_STOCK } from '../models/Product.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { skipFor } from '../validators/commonValidator.ts';
import type { AlertFilters, AlertProductFilters } from '../validators/inventoryAlertValidator.ts';
import { containing } from './inventory.ts';
import { markAllRead, setRead } from './notifications.ts';
import { productsChanged } from './productEvents.ts';
import { IS_LOW, LOW_LIMIT, ON_SALE, stockLevel } from './stockAlerts.ts';

// What a seller sees of their stock alerts (docs/INVENTORY_ALERTS.md). The alerts themselves are ordinary
// notifications, made by services/stockAlerts.ts. `seller` always comes from the access token and is in every
// query: another seller's alert or product is simply not found.

type Id = mongoose.Types.ObjectId;

/** The notification types, and what they are called here. */
const TYPES = { low_stock: 'low_stock', sold_out: 'out_of_stock' } as const satisfies Record<InventoryAlertType, string>;
const STOCK_TYPES = Object.values(TYPES);

const alertsOf = (seller: Id) => ({ user: seller, deletedAt: null, type: { $in: STOCK_TYPES } });

// ---------- The alerts ----------

interface Doc {
  _id: Id;
  type: (typeof STOCK_TYPES)[number];
  title: string;
  message: string;
  product?: Id;
  productTitle?: string;
  stockQuantity?: number;
  link?: string;
  readAt: Date | null;
  createdAt: Date;
  updatedAt?: Date;
}

const views = async (docs: Doc[]): Promise<BeforeJson<InventoryAlert>[]> => {
  const found = (await Product.find({ _id: { $in: docs.flatMap((d) => d.product ?? []) } }).select('title image').lean()) as unknown as {
    _id: Id;
    title: string;
    image?: string;
  }[];
  const products = new Map(found.map((p) => [String(p._id), p]));
  return docs.map((d) => {
    const product = products.get(String(d.product));
    return {
      id: String(d._id),
      type: d.type === TYPES.sold_out ? 'sold_out' : 'low_stock',
      title: d.title,
      message: d.message,
      productId: String(d.product ?? ''),
      productName: product?.title ?? d.productTitle ?? 'Deleted product',
      image: product?.image ?? '',
      stockQuantity: d.stockQuantity ?? null,
      isRead: d.readAt !== null,
      readAt: d.readAt,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt ?? d.createdAt,
      link: product ? (d.link ?? null) : null,
    };
  });
};

const unreadAlerts = (seller: Id) => Notification.countDocuments({ ...alertsOf(seller), readAt: null });

export const listAlerts = async (seller: Id, { type, status, search, page, limit }: AlertFilters) => {
  const filter = {
    ...alertsOf(seller),
    ...(type !== 'all' && { type: TYPES[type] }),
    ...(status === 'unread' && { readAt: null }),
    ...(status === 'read' && { readAt: { $ne: null } }),
    ...(search && { $or: [{ productTitle: containing(search) }, { message: containing(search) }] }),
  };
  const [docs, total, unread] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skipFor({ page, limit })).limit(limit).lean(),
    Notification.countDocuments(filter),
    unreadAlerts(seller),
  ]);
  return { alerts: await views(docs as unknown as Doc[]), total, page, pages: Math.max(1, Math.ceil(total / limit)), unread };
};

/** null when this seller has no such alert. */
export const getAlert = async (seller: Id, id: string) => {
  const doc = (await Notification.findOne({ ...alertsOf(seller), _id: id }).lean()) as unknown as Doc | null;
  return doc && (await views([doc]))[0];
};

/** null when this seller has no such alert. Reading one twice keeps the first time. */
export const readAlert = async (seller: Id, id: string) => {
  if (!(await Notification.exists({ ...alertsOf(seller), _id: id }))) return null;
  const read = await setRead(String(seller), id, true);
  const alert = read && (await getAlert(seller, id));
  return alert && { alert, unread: read.unread };
};

/** Only the stock alerts: other notifications stay as they are. */
export const readAllAlerts = (seller: Id) => markAllRead(String(seller), { type: { $in: STOCK_TYPES } });

// ---------- The products, as they are now ----------

const SOLD_OUT = { stock: { $not: { $gt: 0 } } };
const NEEDS: Record<InventoryAlertType | 'all', Record<string, unknown>> = {
  low_stock: { $expr: IS_LOW },
  sold_out: SOLD_OUT,
  all: { $or: [{ $expr: IS_LOW }, SOLD_OUT] },
};

/** This seller's products that need restocking. */
export const needsRestocking = (seller: Id, type: InventoryAlertType | 'all' = 'all') => ({ seller, ...ON_SALE, ...NEEDS[type] });

/** More in stock than the product's own limit. */
export const ABOVE_LIMIT = { $expr: { $and: [{ $gt: ['$stock', 0] }, { $gt: ['$stock', LOW_LIMIT] }] } };

const SORTS = {
  stock: { stock: 1, updatedAt: -1, _id: 1 },
  recent: { updatedAt: -1, _id: -1 },
  name: { title: 1, _id: 1 },
} as const;

interface ProductRow {
  _id: Id;
  title: string;
  image?: string;
  sku?: string;
  stock?: number;
  lowStockThreshold?: number;
  isActive?: boolean;
  updatedAt: Date;
}

export const listAlertProducts = async (seller: Id, { type, search, sort, page, limit }: AlertProductFilters) => {
  const words = containing(search);
  const filter = { $and: [needsRestocking(seller, type), ...(search ? [{ $or: [{ title: words }, { brand: words }, { sku: words }] }] : [])] };
  const [rows, total] = await Promise.all([
    Product.find(filter)
      .sort(SORTS[sort])
      .skip(skipFor({ page, limit }))
      .limit(limit)
      .select('title image sku stock lowStockThreshold isActive updatedAt')
      .lean(),
    Product.countDocuments(filter),
  ]);
  const products = (rows as unknown as ProductRow[]).map(
    (p): BeforeJson<InventoryAlertProduct> => ({
      id: String(p._id),
      title: p.title,
      image: p.image ?? '',
      sku: p.sku ?? '',
      stock: p.stock ?? 0,
      lowStockThreshold: p.lowStockThreshold ?? DEFAULT_LOW_STOCK,
      alertType: (p.stock ?? 0) > 0 ? 'low_stock' : 'sold_out',
      isActive: p.isActive !== false,
      updatedAt: p.updatedAt,
    }),
  );
  return { products, total, page, pages: Math.max(1, Math.ceil(total / limit)) };
};

export const alertSummary = async (seller: Id): Promise<InventoryAlertSummary> => {
  const [[counts], unread] = await Promise.all([
    Product.aggregate<{ products: number; lowStock: number; soldOut: number }>([
      { $match: { seller, ...ON_SALE } },
      {
        $group: {
          _id: null,
          products: { $sum: 1 },
          lowStock: { $sum: { $cond: [IS_LOW, 1, 0] } },
          soldOut: { $sum: { $cond: [{ $gt: ['$stock', 0] }, 0, 1] } },
        },
      },
    ]),
    unreadAlerts(seller),
  ]);
  const { products = 0, lowStock = 0, soldOut = 0 } = counts ?? {};
  return { lowStock, soldOut, needRestocking: lowStock + soldOut, products, unread };
};

/** null when this seller has no such product. A lower or higher limit can change its state: looked at right away. */
export const setLowStockThreshold = async (seller: Id, id: string, lowStockThreshold: number) => {
  const product = (await Product.findOneAndUpdate({ _id: id, seller }, { $set: { lowStockThreshold } }, { returnDocument: 'before' })
    .select('title stock lowStockThreshold')
    .lean()) as unknown as ProductRow | null;
  if (!product) return null;
  void productsChanged([product._id]);
  const stock = product.stock ?? 0;
  return {
    changed: (product.lowStockThreshold ?? DEFAULT_LOW_STOCK) !== lowStockThreshold,
    product: { id: String(product._id), title: product.title, stock, lowStockThreshold, alertStatus: stockLevel({ stock, lowStockThreshold }) },
  };
};
