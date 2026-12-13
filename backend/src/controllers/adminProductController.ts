import type { AdminProductListResponse, AdminProductQuery, AdminProductResponse, ProductStatus, ProductSettingsResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { isCloudinaryConfigured } from '../config/cloudinary.ts';
import { IMAGE_MIME_TYPES, uploadConfig } from '../config/uploadConfig.ts';
import Product, { DEFAULT_LOW_STOCK, PRODUCT_STATUSES } from '../models/Product.js';
import { loadCategoryTree, subtree } from '../services/categoryTree.ts';
import { escapeRegex } from '../services/productListing.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { productJson } from '../utils/modelJson.ts';
import { pageParams, pickOption } from '../validators/sellerValidator.ts';

// Admin product management: every product (drafts, archived, unlisted and sellers' too),
// with the admin-only fields (cost price). Creating / editing goes through /api/products.

const STATUS_FILTERS: NonNullable<AdminProductQuery['status']>[] = ['all', ...(PRODUCT_STATUSES as ProductStatus[])];
const STOCK_FILTERS: NonNullable<AdminProductQuery['stock']>[] = ['all', 'in_stock', 'low_stock', 'out_of_stock'];
const SORT_OPTIONS = ['newest', 'oldest', 'name', 'price_asc', 'price_desc', 'stock_asc', 'stock_desc'] as const;

const SORTS: Record<(typeof SORT_OPTIONS)[number], Record<string, 1 | -1>> = {
  newest: { createdAt: -1 },
  oldest: { createdAt: 1 },
  name: { title: 1 },
  price_asc: { price: 1 },
  price_desc: { price: -1 },
  stock_asc: { stock: 1 },
  stock_desc: { stock: -1 },
};

const badQuery = (res: Response, message: string) => fail(res, 400, 'INVALID_QUERY', message);

/** With the shop's name in place of the seller's id. */
const withShop = (product: InstanceType<typeof Product>) => {
  const shopName = (product.seller as unknown as { seller?: { shopName?: string } } | null)?.seller?.shopName;
  return { ...productJson(product), seller: shopName ? { shopName } : null };
};

const threshold = { $ifNull: ['$lowStockThreshold', DEFAULT_LOW_STOCK] };

// GET /api/admin/products?search=&status=&stock=&category=&sort=&page=&limit=
export const listProducts = async (req: Request, res: Reply<AdminProductListResponse>) => {
  const status = pickOption(req.query.status, STATUS_FILTERS, 'all');
  if (!status) return badQuery(res, `status must be one of: ${STATUS_FILTERS.join(', ')}`);
  const stock = pickOption(req.query.stock, STOCK_FILTERS, 'all');
  if (!stock) return badQuery(res, `stock must be one of: ${STOCK_FILTERS.join(', ')}`);
  const sort = pickOption(req.query.sort, SORT_OPTIONS, 'newest');
  if (!sort) return badQuery(res, `sort must be one of: ${SORT_OPTIONS.join(', ')}`);
  const { limit, page, skip } = pageParams(req.query, 10);

  const base: Record<string, unknown> = {};
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 80) : '';
  if (search) {
    const re = new RegExp(escapeRegex(search), 'i');
    base.$or = [{ title: re }, { brand: re }, { sku: re }, { tags: search.toLowerCase() }];
  }
  if (typeof req.query.category === 'string' && req.query.category) {
    // A main category also lists the products of its sub-categories.
    const node = (await loadCategoryTree()).bySlug.get(req.query.category.toLowerCase());
    base.categoryId = { $in: node ? subtree(node).map((c) => c._id) : [] };
  }
  if (stock === 'out_of_stock') base.stock = { $lte: 0 };
  if (stock === 'low_stock') base.$expr = { $and: [{ $gt: ['$stock', 0] }, { $lte: ['$stock', threshold] }] };
  if (stock === 'in_stock') base.$expr = { $gt: ['$stock', threshold] };

  // Older products have no status yet: they count as active.
  const filter = {
    ...base,
    ...(status === 'active' && { status: { $nin: ['draft', 'archived'] } }),
    ...(status === 'draft' && { status: 'draft' }),
    ...(status === 'archived' && { status: 'archived' }),
  };

  const [products, total, counts] = await Promise.all([
    Product.find(filter)
      .sort({ ...SORTS[sort], _id: -1 })
      .skip(skip)
      .limit(limit)
      .select('+costPrice -description -highlights')
      .populate('seller', 'seller.shopName'),
    Product.countDocuments(filter),
    Product.aggregate([
      { $match: base },
      { $group: { _id: { $ifNull: ['$status', 'active'] }, n: { $sum: 1 } } },
    ]),
  ]);

  const byStatus = Object.fromEntries(counts.map((c: { _id: string; n: number }) => [c._id, c.n]));
  res.json({
    success: true,
    products: products.map(withShop),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    counts: {
      all: counts.reduce((sum: number, c: { n: number }) => sum + c.n, 0),
      active: byStatus.active ?? 0,
      draft: byStatus.draft ?? 0,
      archived: byStatus.archived ?? 0,
    },
  });
};

// GET /api/admin/products/:id   (fills the edit form)
export const getProduct = async (req: Request, res: Reply<AdminProductResponse>) => {
  const id = String(req.params.id);
  if (!mongoose.isValidObjectId(id)) {
    return fail(res, 400, 'INVALID_PRODUCT_ID', 'Invalid product id');
  }
  const product = await Product.findById(id).select('+costPrice').populate('seller', 'seller.shopName');
  if (!product) return fail(res, 404, 'PRODUCT_NOT_FOUND', 'Product not found');
  const json = withShop(product);
  res.json({ success: true, data: { product: json }, product: json });
};

// GET /api/admin/product-settings   (photo limits for the form; no secrets)
export const getProductSettings = (_req: Request, res: Reply<ProductSettingsResponse>) => {
  const cfg = uploadConfig();
  const storage = cfg.provider === 'local' ? 'local' : isCloudinaryConfigured() ? 'cloudinary' : cfg.localFallback ? 'local' : 'none';
  res.json({
    success: true,
    images: { maxImages: cfg.maxImages, maxBytes: cfg.maxBytes, types: [...IMAGE_MIME_TYPES], storage },
  });
};
