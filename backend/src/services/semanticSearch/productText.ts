import crypto from 'node:crypto';
import type { CategoryTree } from '../categoryTree.ts';
import { MAX_TEXT_CHARS, prepareText } from './embeddings.ts';

// What a product's embedding is made from (docs/SEMANTIC_SEARCH.md): its meaningful text as labelled lines, the most
// telling first. For example:
//
//   Product: Nike Air Max 270
//   Brand: Nike
//   Category: Fashion > Shoes > Running Shoes
//   Summary: Comfortable running shoes with air cushioning.
//   Key features: Max Air unit; Breathable mesh upper
//   Tags: running, sneakers, men
//   Description: ...
//
// Only these fields (models/Product.js EMBEDDED_FIELDS): a change of stock, price or views never makes a new one.
// Prices aren't in it on purpose: they change often, and price ranges are filters ("under 50,000"), not meaning.

/** The fields read for the text. Keep in step with EMBEDDED_FIELDS in models/Product.js. */
export interface EmbeddableProduct {
  title?: string | null;
  brand?: string | null;
  category?: string | null;
  categoryId?: unknown;
  subcategory?: string | null;
  shortDescription?: string | null;
  description?: string | null;
  highlights?: readonly string[] | null;
  tags?: readonly string[] | null;
}

/** For a database query: exactly what productText reads. */
export const EMBEDDABLE_PROJECTION = {
  title: 1,
  brand: 1,
  category: 1,
  categoryId: 1,
  subcategory: 1,
  shortDescription: 1,
  description: 1,
  highlights: 1,
  tags: 1,
} as const;

/** Descriptions may be written with HTML or Markdown: only their words count. */
const plain = (text: string) =>
  text
    .replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/[*_`#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const list = (items: readonly string[] | null | undefined) =>
  [...new Set((items ?? []).map((item) => plain(String(item))).filter(Boolean))];

/** The category's path by name ("Electronics > Laptops"), or its slug made readable when it isn't in the tree. */
const categoryPath = (product: EmbeddableProduct, tree: CategoryTree) => {
  const node = product.categoryId ? tree.byId.get(String(product.categoryId)) : product.category ? tree.bySlug.get(product.category) : undefined;
  if (node) return [...node.ancestors, node].map((c) => c.name).join(' > ');
  return (product.category ?? '').replace(/[-_]+/g, ' ').trim();
};

/** The text that is embedded for a product. Hidden categories still describe the product, so they count too. */
export const productText = (product: EmbeddableProduct, tree: CategoryTree): string => {
  const lines: string[] = [];
  const add = (label: string, value: string) => {
    if (value) lines.push(`${label}: ${value}`);
  };
  add('Product', plain(product.title ?? ''));
  add('Brand', plain(product.brand ?? ''));
  const category = categoryPath(product, tree);
  add('Category', [category, plain(product.subcategory ?? '')].filter(Boolean).join(' > '));
  add('Summary', plain(product.shortDescription ?? ''));
  add('Key features', list(product.highlights).join('; '));
  add('Tags', list(product.tags).join(', '));
  // Last and cut to what is left: a very long description mustn't push the name and category out.
  const used = lines.join('\n').length + '\nDescription: '.length;
  add('Description', plain(product.description ?? '').slice(0, Math.max(0, MAX_TEXT_CHARS - used)));
  return prepareText(lines.join('\n'));
};

/** Names one text embedded with one model: equal hashes, nothing to do. */
export const embeddingHash = (text: string, model: string) => crypto.createHash('sha256').update(`${model}\n${text}`).digest('hex');
