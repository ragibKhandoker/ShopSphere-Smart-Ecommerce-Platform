import Category from '../models/Category.js';
import Product, { LISTED } from '../models/Product.js';

// GET /api/categories — each category with its live product count
export const getCategories = async (req, res) => {
  const [categories, counts] = await Promise.all([
    Category.find().sort({ order: 1, name: 1 }).lean(),
    // Hidden products (drafts, unlisted, or from a seller who isn't approved) are not counted.
    Product.aggregate([{ $match: LISTED }, { $group: { _id: '$category', count: { $sum: 1 } } }]),
  ]);

  const countBySlug = Object.fromEntries(counts.map((c) => [c._id, c.count]));
  res.json(categories.map((c) => ({ ...c, productCount: countBySlug[c.slug] || 0 })));
};

// POST /api/categories
export const createCategory = async (req, res) => {
  const category = await Category.create(req.body);
  res.status(201).json(category);
};
