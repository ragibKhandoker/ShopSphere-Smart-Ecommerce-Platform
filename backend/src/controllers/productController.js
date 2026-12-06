import mongoose from 'mongoose';
import Product from '../models/Product.js';

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SORTS = {
  price_asc: { price: 1 },
  price_desc: { price: -1 },
  rating: { rating: -1, reviews: -1 },
  newest: { createdAt: -1 },
  popular: { sold: -1 },
};

// GET /api/products
// Query: search, category, flashSale, bestSeller, newArrival (=true), ids (comma-separated), sort, page, limit
export const getProducts = async (req, res) => {
  const { search, category, flashSale, bestSeller, newArrival, sort, ids } = req.query;
  const filter = {};

  // A specific set of products, e.g. the items saved in a wishlist. Invalid ids are ignored.
  if (typeof ids === 'string') {
    const valid = ids.split(',').map((s) => s.trim()).filter((s) => mongoose.isValidObjectId(s)).slice(0, 100);
    filter._id = { $in: valid };
  }

  if (search) {
    const re = new RegExp(escapeRegex(search.trim()), 'i');
    filter.$or = [{ title: re }, { brand: re }, { category: re }];
  }
  if (category) filter.category = category.toLowerCase();
  if (flashSale === 'true') filter.isFlashSale = true;
  if (bestSeller === 'true') filter.isBestSeller = true;
  if (newArrival === 'true') filter.isNewArrival = true;

  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 100);
  const page = Math.max(Number(req.query.page) || 1, 1);

  const [products, total] = await Promise.all([
    Product.find(filter)
      .sort(SORTS[sort] || { reviews: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Product.countDocuments(filter),
  ]);

  res.json({ products, total, page, pages: Math.ceil(total / limit) });
};

// GET /api/products/brands
export const getBrands = async (req, res) => {
  const brands = await Product.aggregate([
    { $group: { _id: '$brand', count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
    { $project: { _id: 0, name: '$_id', count: 1 } },
  ]);
  res.json(brands);
};

// GET /api/products/:id
export const getProductById = async (req, res) => {
  const product = await Product.findById(req.params.id);
  if (!product) return res.status(404).json({ message: 'Product not found' });
  res.json(product);
};

// POST /api/products
export const createProduct = async (req, res) => {
  const product = await Product.create(req.body);
  res.status(201).json(product);
};

// PUT /api/products/:id
export const updateProduct = async (req, res) => {
  const product = await Product.findByIdAndUpdate(req.params.id, req.body, {
    returnDocument: 'after',
    runValidators: true,
  });
  if (!product) return res.status(404).json({ message: 'Product not found' });
  res.json(product);
};

// DELETE /api/products/:id
export const deleteProduct = async (req, res) => {
  const product = await Product.findByIdAndDelete(req.params.id);
  if (!product) return res.status(404).json({ message: 'Product not found' });
  res.json({ message: 'Product deleted' });
};
