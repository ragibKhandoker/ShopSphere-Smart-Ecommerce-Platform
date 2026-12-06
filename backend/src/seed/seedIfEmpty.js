import Banner from '../models/Banner.js';
import Category from '../models/Category.js';
import Product from '../models/Product.js';
import Testimonial from '../models/Testimonial.js';
import { banners, categories, products, testimonials } from './seedData.js';

// Fills only collections that are completely empty, so a fresh database shows the demo store.
// Never deletes or changes existing documents. Disable with AUTO_SEED=false in backend/.env.
export default async function seedIfEmpty() {
  const sets = [
    ['categories', Category, categories],
    ['banners', Banner, banners],
    ['products', Product, products],
    ['testimonials', Testimonial, testimonials],
  ];

  const seeded = [];
  for (const [name, Model, docs] of sets) {
    if ((await Model.estimatedDocumentCount()) === 0) {
      await Model.insertMany(docs);
      seeded.push(`${docs.length} ${name}`);
    }
  }
  return seeded;
}
