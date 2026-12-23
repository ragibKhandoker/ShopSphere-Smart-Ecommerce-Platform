import Product, { LIVE } from '../../models/Product.js';
import type { CategoryTree } from '../categoryTree.ts';

/** Is there a page customers can open at this address: "/product/<slug>", or "/category/<path>" in full? (docs/SEO.md) */
export const canonicalExists = async (path: string, tree: CategoryTree) => {
  const [, kind, ...names] = path.split('/');
  const slug = names.at(-1) ?? '';
  if (kind === 'category') {
    const node = tree.bySlug.get(slug);
    return Boolean(node?.visible && node.path === names.join('/'));
  }
  // One that is itself a copy of another page can't be the original.
  return kind === 'product' && Boolean(await Product.exists({ ...LIVE, visibility: { $ne: 'unlisted' }, slug, canonicalPath: null }));
};
