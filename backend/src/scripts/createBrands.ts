// Products from before the brand list only carry a brand's name. This adds a brand for each of those
// names and links the products to it. Safe to run again: existing brands are never changed.
//   npm run create-brands               -> add them
//   npm run create-brands -- --dry-run  -> only show what would be added
import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import Brand from '../models/Brand.ts';
import { createBrandsFromProducts, unlinkedBrandNames } from '../services/brands.ts';

try {
  await connectDB();
  const names = await unlinkedBrandNames();
  if (!names.length) console.log('Every product with a brand name is already linked to a brand.');
  for (const { name, products } of names) console.log(`  ${name}: ${products} ${products === 1 ? 'product' : 'products'}`);
  if (names.length && process.argv.includes('--dry-run')) {
    console.log('Dry run: nothing was changed.');
  } else if (names.length) {
    // The unique indexes on name and slug must exist before anything is added.
    await Brand.init();
    const { created, linked } = await createBrandsFromProducts();
    console.log(`Added ${created} brands and linked ${linked} products.`);
  }
} catch (err) {
  console.error((err as Error).message);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
