// Groups the demo store's flat categories (as in seed/seedData.js): Smartphones, Laptops and
// Audio under Electronics; Watches, Shoes and Bags under Fashion. Also fills in missing
// descriptions. Safe to run again: it only touches categories that are still main categories
// without sub-categories, never moves products, and every old link keeps working.
//   npm run organize-categories
import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import Category from '../models/Category.js';
import { categories } from '../seed/seedData.js';
import { loadCategoryTree } from '../services/categoryTree.ts';

type Demo = { slug: string; name: string; parent?: string; description?: string; order?: number };

try {
  await connectDB();
  for (const demo of categories as Demo[]) {
    const tree = await loadCategoryTree();
    const node = tree.bySlug.get(demo.slug);
    if (!node) continue;
    const set: Record<string, unknown> = {};
    if (demo.description && !node.description) set.description = demo.description;
    const parent = demo.parent ? tree.bySlug.get(demo.parent) : undefined;
    if (parent && parent.level === 1 && !node.parentId && !node.children.length) {
      set.parentId = parent._id;
      set.order = demo.order;
      console.log(`${node.name} -> ${parent.name}`);
    }
    if (Object.keys(set).length) await Category.updateOne({ _id: node._id }, { $set: set });
  }
  console.log('Categories are organised.');
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
