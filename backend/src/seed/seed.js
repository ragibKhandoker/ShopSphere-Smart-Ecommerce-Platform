// Loads the demo store data into MongoDB Atlas.
//   npm run seed          -> replace products, categories, banners and testimonials with the demo data
//   npm run seed:destroy  -> delete them all
// Newsletter subscribers are never touched.
import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import Banner from '../models/Banner.js';
import Category from '../models/Category.js';
import Product from '../models/Product.js';
import Testimonial from '../models/Testimonial.js';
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
    console.log('🗑️  All products, categories, banners and testimonials deleted.');
  } else {
    await seedCategories(categories);
    await Banner.insertMany(banners);
    await Product.insertMany(products);
    await Testimonial.insertMany(testimonials);
    console.log(
      `🌱 Seeded ${categories.length} categories, ${banners.length} banners, ` +
        `${products.length} products, ${testimonials.length} testimonials.`,
    );
  }
} catch (err) {
  console.error(`❌ Seed failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
