// Loads the demo store data into MongoDB Atlas.
//   npm run seed          -> replace products, categories, banners and testimonials with the demo data
//                            and add the demo products' brands (brands already there are kept)
//   npm run seed:destroy  -> delete them all, and every brand
// Newsletter subscribers are never touched.
import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import Banner from '../models/Banner.js';
import Brand from '../models/Brand.ts';
import Category from '../models/Category.js';
import Product from '../models/Product.js';
import Testimonial from '../models/Testimonial.js';
import { createBrandsFromProducts } from '../services/brands.ts';
import seedCategories from './seedCategories.js';
import { banners, categories, products, testimonials } from './seedData.js';

const destroy = process.argv.includes('--destroy');

try {
  const conn = await connectDB();
  console.log(`✅ Connected to MongoDB Atlas (${conn.connection.name})`);

  await Promise.all([
    Product.deleteMany(),
    Category.deleteMany(),
    Banner.deleteMany(),
    Testimonial.deleteMany(),
  ]);

  if (destroy) {
    await Brand.deleteMany();
    console.log('🗑️  All products, categories, brands, banners and testimonials deleted.');
  } else {
    await seedCategories(categories);
    await Banner.insertMany(banners);
    await Product.insertMany(products);
    await Testimonial.insertMany(testimonials);
    await Brand.init();
    const brands = await createBrandsFromProducts();
    console.log(
      `🌱 Seeded ${categories.length} categories, ${banners.length} banners, ` +
        `${products.length} products, ${brands.created} new brands, ${testimonials.length} testimonials.`,
    );
  }
} catch (err) {
  console.error(`❌ Seed failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
