import Product, { uniqueProductSlug } from '../models/Product.js';

// Products from before slugs existed get one, so their shared links show a name instead of an id
// (docs/PRODUCT_SHARING.md). Nothing else about them changes, their last-changed date included.

const MISSING = { slug: { $in: [null, ''] } };

export const productsWithoutSlug = async () => (await Product.find(MISSING).sort({ _id: 1 }).select('title').lean()).map((p) => ({ id: p._id, title: String(p.title) }));

/** One at a time, so two products with the same name get different slugs. Returns how many got one. */
export const addMissingSlugs = async () => {
  let added = 0;
  for (const { id, title } of await productsWithoutSlug()) {
    const slug = await uniqueProductSlug(title, id);
    const { modifiedCount } = await Product.updateOne({ _id: id, ...MISSING }, { $set: { slug } }, { timestamps: false });
    added += modifiedCount;
  }
  return added;
};
