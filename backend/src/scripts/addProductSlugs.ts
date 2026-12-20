// Gives products from before slugs existed one, for links like /product/samsung-galaxy-s25-ultra. Safe to run
// again: a slug that exists is never changed, and links with the product's id keep working.
//   npm run add-product-slugs               -> add them
//   npm run add-product-slugs -- --dry-run  -> only show which products would get one
import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import { addMissingSlugs, productsWithoutSlug } from '../services/productSlugs.ts';

try {
  await connectDB();
  const products = await productsWithoutSlug();
  if (!products.length) console.log('Every product has a slug already.');
  for (const { title } of products) console.log(`  ${title}`);
  if (products.length && process.argv.includes('--dry-run')) console.log(`Dry run: ${products.length} products would get a slug. Nothing was changed.`);
  else if (products.length) console.log(`Added a slug to ${await addMissingSlugs()} products.`);
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
