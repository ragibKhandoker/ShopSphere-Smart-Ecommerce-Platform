import Category from '../models/Category.js';

// Inserts the demo categories: main ones first, then the sub-categories, whose `parent` is the
// slug of their main category.
export default async function seedCategories(categories) {
  const main = await Category.insertMany(categories.filter((c) => !c.parent));
  const idBySlug = new Map(main.map((c) => [c.slug, c._id]));
  await Category.insertMany(
    categories.filter((c) => c.parent).map(({ parent, ...c }) => ({ ...c, parentId: idBySlug.get(parent) })),
  );
}
