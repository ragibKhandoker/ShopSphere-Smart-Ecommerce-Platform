import Banner from '../models/Banner.js';
import Category from '../models/Category.js';
import Product from '../models/Product.js';
import Testimonial from '../models/Testimonial.js';
import { createBrandsFromProducts } from '../services/brands.ts';
import { productDetails } from './productDetails.js';
import seedCategories from './seedCategories.js';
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
      if (Model === Category) await seedCategories(docs);
      else await Model.insertMany(docs);
      seeded.push(`${docs.length} ${name}`);
      // The demo products name their brands: add those to the brand list.
      if (Model === Product) seeded.push(`${(await createBrandsFromProducts()).created} brands`);
    }
  }
  await fillMissingDetails();
  return seeded;
}

// Products created before descriptions existed: add the demo description and highlights,
// matched by title. Only fills empty fields, never overwrites text someone has written.
async function fillMissingDetails() {
  const missing = await Product.find(
    { $or: [{ description: '' }, { description: { $exists: false } }] },
    { title: 1, highlights: 1 },
  ).lean();
  const ops = missing
    .filter((p) => productDetails[p.title])
    .map((p) => {
      const { description, highlights } = productDetails[p.title];
      const set = { description };
      if (!p.highlights?.length) set.highlights = highlights;
      return { updateOne: { filter: { _id: p._id }, update: { $set: set } } };
    });
  if (ops.length) await Product.bulkWrite(ops);
}
