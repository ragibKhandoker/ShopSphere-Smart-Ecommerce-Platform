import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import Category from '../models/Category.js';
import Product from '../models/Product.js';
import { priceRuleError, validateProduct } from '../validators/productValidator.ts';

// Products: anyone can browse; admins and approved sellers manage them.
// A seller can only change their own products; admins can change any product.

type AuthUser = { id: string; role: 'customer' | 'seller' | 'admin' };
const authUser = (req: Request) => (req as Request & { user: AuthUser }).user;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SORTS: Record<string, Record<string, 1 | -1>> = {
  price_asc: { price: 1 },
  price_desc: { price: -1 },
  rating: { rating: -1, reviews: -1 },
  newest: { createdAt: -1 },
  popular: { sold: -1 },
};

// Hidden products (e.g. from a seller who isn't approved) never show in the shop.
const VISIBLE = { isActive: { $ne: false } };

const notFound = (res: Response) => res.status(404).json({ success: false, message: 'Product not found' });

const validationError = (res: Response, errors: Record<string, string>) =>
  res.status(400).json({ success: false, message: Object.values(errors)[0], errors });

const categorySlugs = async () => (await Category.find().select('slug').lean()).map((c) => String(c.slug));

// GET /api/products
// Query: search, category, flashSale, bestSeller, newArrival (=true), ids (comma-separated), sort, page, limit
export const getProducts = async (req: Request, res: Response) => {
  const q = req.query as Record<string, string | undefined>;
  const filter: Record<string, unknown> = { ...VISIBLE };

  // A specific set of products, e.g. the items saved in a wishlist. Invalid ids are ignored.
  if (typeof q.ids === 'string') {
    const valid = q.ids
      .split(',')
      .map((s) => s.trim())
      .filter((s) => mongoose.isValidObjectId(s))
      .slice(0, 100);
    filter._id = { $in: valid };
  }

  if (typeof q.search === 'string' && q.search.trim()) {
    const re = new RegExp(escapeRegex(q.search.trim()), 'i');
    filter.$or = [{ title: re }, { brand: re }, { category: re }];
  }
  if (typeof q.category === 'string' && q.category) filter.category = q.category.toLowerCase();
  if (q.flashSale === 'true') filter.isFlashSale = true;
  if (q.bestSeller === 'true') filter.isBestSeller = true;
  if (q.newArrival === 'true') filter.isNewArrival = true;

  const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 100);
  const page = Math.max(Number(q.page) || 1, 1);

  const [products, total] = await Promise.all([
    Product.find(filter)
      .sort(SORTS[q.sort ?? ''] || { reviews: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Product.countDocuments(filter),
  ]);

  res.json({ products, total, page, pages: Math.ceil(total / limit) });
};

// GET /api/products/brands
export const getBrands = async (_req: Request, res: Response) => {
  const brands = await Product.aggregate([
    { $match: VISIBLE },
    { $group: { _id: '$brand', count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
    { $project: { _id: 0, name: '$_id', count: 1 } },
  ]);
  res.json(brands);
};

// GET /api/products/:id   (adds "Sold by": the seller's shop name only)
export const getProductById = async (req: Request, res: Response) => {
  if (!mongoose.isValidObjectId(req.params.id)) return notFound(res);
  const product = await Product.findOne({ _id: req.params.id, ...VISIBLE }).populate('seller', 'seller.shopName seller.slug');
  if (!product) return notFound(res);

  const json = product.toJSON() as Record<string, unknown>;
  const shop = (product.seller as unknown as { seller?: { shopName: string; slug: string } } | null)?.seller;
  json.seller = shop ? { shopName: shop.shopName, slug: shop.slug } : null;
  res.json(json);
};

// POST /api/products   (admin, or an approved seller: requireApprovedSeller runs first)
export const createProduct = async (req: Request, res: Response) => {
  const { id, role } = authUser(req);
  const { data, errors } = validateProduct(req.body, { canPromote: role === 'admin', categories: await categorySlugs() });
  const priceError = priceRuleError(data.price, data.oldPrice);
  if (priceError) errors.oldPrice = priceError;
  if (Object.keys(errors).length) return validationError(res, errors);

  const product = await Product.create({ ...data, ...(role === 'seller' && { seller: id }), isActive: true });
  res.status(201).json({ success: true, message: 'Product added', product });
};

// Loads a product the current user may change: any product for admins, own products for sellers.
// Someone else's product looks "not found" to a seller, so they can't learn which ids exist.
const loadEditable = async (req: Request) => {
  if (!mongoose.isValidObjectId(req.params.id)) return null;
  const { id, role } = authUser(req);
  return Product.findOne({ _id: req.params.id, ...(role === 'seller' && { seller: id }) });
};

// PUT /api/products/:id
export const updateProduct = async (req: Request, res: Response) => {
  const product = await loadEditable(req);
  if (!product) return notFound(res);

  const { role } = authUser(req);
  const { data, errors } = validateProduct(req.body, {
    partial: true,
    canPromote: role === 'admin',
    categories: await categorySlugs(),
  });
  // Clearing the regular price removes the discount.
  const clearOldPrice = req.body?.oldPrice === null || req.body?.oldPrice === '';
  const priceError = priceRuleError(data.price ?? product.price, clearOldPrice ? null : (data.oldPrice ?? product.oldPrice));
  if (priceError) errors.oldPrice = priceError;
  if (Object.keys(errors).length) return validationError(res, errors);

  product.set(data);
  if (clearOldPrice) product.set('oldPrice', undefined);
  await product.save();
  res.json({ success: true, message: 'Product updated', product });
};

// DELETE /api/products/:id   (past orders keep their own copy of the product's details)
export const deleteProduct = async (req: Request, res: Response) => {
  const product = await loadEditable(req);
  if (!product) return notFound(res);
  await product.deleteOne();
  res.json({ success: true, message: 'Product deleted' });
};
