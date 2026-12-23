import type { AdminProductListResponse, AdminProductResponse, ProductSettingsResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { isCloudinaryConfigured } from '../config/cloudinary.ts';
import { IMAGE_MIME_TYPES, uploadConfig } from '../config/uploadConfig.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import Product, { DEFAULT_LOW_STOCK } from '../models/Product.js';
import { loadCategoryTree, subtree } from '../services/categoryTree.ts';
import { escapeRegex } from '../services/productListing.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { productJson } from '../utils/modelJson.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { listAdminProductsRequest, productRequest, type ADMIN_SORTS } from '../validators/productValidator.ts';

// Admin product management: every product (drafts, archived, unlisted and sellers' too),
// with the admin-only fields (cost price). Creating / editing goes through /api/v1/products.

const SORTS: Record<(typeof ADMIN_SORTS)[number], Record<string, 1 | -1>> = {
  newest: { createdAt: -1 },
  oldest: { createdAt: 1 },
  name: { title: 1 },
  price_asc: { price: 1 },
  price_desc: { price: -1 },
  stock_asc: { stock: 1 },
  stock_desc: { stock: -1 },
};

/** With the shop's name in place of the seller's id. */
const withShop = (product: InstanceType<typeof Product>) => {
  const shopName = (product.seller as unknown as { seller?: { shopName?: string } } | null)?.seller?.shopName;
  return { ...productJson(product), seller: shopName ? { shopName } : null };
};

const threshold = { $ifNull: ['$lowStockThreshold', DEFAULT_LOW_STOCK] };

// GET /api/v1/admin/products?search=&status=&stock=&category=&sort=&page=&limit=
export const listProducts = async (req: Request, res: Reply<AdminProductListResponse>) => {
  const { status, stock, category, sort, search, page, limit } = validated(req, listAdminProductsRequest).query;

  const base: Record<string, unknown> = {};
  if (search) {
    const re = new RegExp(escapeRegex(search), 'i');
    base.$or = [{ title: re }, { brand: re }, { sku: re }, { tags: search.toLowerCase() }];
  }
  if (category) {
    // A main category also lists the products of its sub-categories.
    const node = (await loadCategoryTree()).bySlug.get(category);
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
      .skip(skipFor({ page, limit }))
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

// GET /api/v1/admin/products/:id   (fills the edit form)
export const getProduct = async (req: Request, res: Reply<AdminProductResponse>) => {
  const { id } = validated(req, productRequest).params;
  const product = await Product.findById(id).select('+costPrice +seoKeywords').populate('seller', 'seller.shopName');
  if (!product) return fail(res, 404, 'PRODUCT_NOT_FOUND', 'Product not found');
  const json = withShop(product);
  res.json({ success: true, data: { product: json }, product: json });
};

// GET /api/v1/admin/product-settings   (photo limits for the form; no secrets)
export const getProductSettings = (_req: Request, res: Reply<ProductSettingsResponse>) => {
  const cfg = uploadConfig();
  const storage = cfg.provider === 'local' ? 'local' : isCloudinaryConfigured() ? 'cloudinary' : cfg.localFallback ? 'local' : 'none';
  res.json({
    success: true,
    images: { maxImages: cfg.maxImages, maxBytes: cfg.maxBytes, types: [...IMAGE_MIME_TYPES], storage },
  });
};
