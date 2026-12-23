import { normalizeKeyword } from '../../utils/searchKeyword.ts';
import { subtree, type CategoryTree } from '../categoryTree.ts';

// The deterministic intent check of the search evaluation suite (docs/ASSISTANT_EVALUATION.md). No AI judges the AI:
// a returned product "fits the intent" when its own catalogue data matches what the case says a fitting product is:
//
//   - category: it is in one of the expected categories or their sub-categories (when the case names any);
//   - attributes: its text (name, brand, tags, highlights, descriptions, category) contains at least half of the
//     expected attribute phrases; a phrase matches when each of its words (3+ letters) appears;
//   - price: it costs at most maxPrice (when the case sets one).
//
// The intent score of a search is the share of its top-K products that fit. Products in the wrong category are named,
// so an admin sees what the search confused the query with.

export interface IntentExpectation {
  expectedCategories: string[];
  expectedAttributes: string[];
  maxPrice: number | null;
}

export interface IntentProduct {
  _id: unknown;
  title?: string;
  brand?: string;
  categoryId?: unknown;
  category?: string;
  subcategory?: string;
  tags?: string[];
  highlights?: string[];
  shortDescription?: string;
  description?: string;
  price?: number;
}

/** Whether the case says anything a product can be checked against. */
export const hasIntentCriteria = (e: IntentExpectation) => e.expectedCategories.length > 0 || e.expectedAttributes.length > 0 || e.maxPrice !== null;

const textOf = (p: IntentProduct, categoryName: string) =>
  normalizeKeyword([p.title, p.brand, categoryName, p.subcategory, ...(p.tags ?? []), ...(p.highlights ?? []), p.shortDescription, p.description].filter(Boolean).join(' ').replace(/<[^>]*>/g, ' '));

/** Each word of 3+ letters of the phrase appears in the text. */
export const phraseMatches = (text: string, phrase: string) => {
  const words = normalizeKeyword(phrase).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
  return words.length > 0 && words.every((w) => text.includes(w));
};

export interface IntentChecker {
  fits: (p: IntentProduct) => boolean;
  /** The product's category name when it isn't one of the expected ones, else null. */
  wrongCategory: (p: IntentProduct) => string | null;
}

export const intentChecker = (e: IntentExpectation, tree: CategoryTree): IntentChecker => {
  const allowed = new Set<string>();
  for (const slug of e.expectedCategories) {
    const node = tree.bySlug.get(slug);
    if (node) for (const n of subtree(node)) allowed.add(String(n._id));
  }
  const categoryOf = (p: IntentProduct) => tree.byId.get(String(p.categoryId ?? '')) ?? (p.category ? tree.bySlug.get(p.category) : undefined);
  const inCategory = (p: IntentProduct) => {
    if (!e.expectedCategories.length) return true;
    const node = categoryOf(p);
    return Boolean(node && allowed.has(String(node._id)));
  };
  return {
    fits: (p) => {
      if (!hasIntentCriteria(e)) return false;
      if (!inCategory(p)) return false;
      if (e.maxPrice !== null && (typeof p.price !== 'number' || p.price > e.maxPrice)) return false;
      if (e.expectedAttributes.length) {
        const text = textOf(p, categoryOf(p)?.name ?? '');
        const matched = e.expectedAttributes.filter((a) => phraseMatches(text, a)).length;
        if (matched / e.expectedAttributes.length < 0.5) return false;
      }
      return true;
    },
    wrongCategory: (p) => (e.expectedCategories.length && !inCategory(p) ? (categoryOf(p)?.name ?? p.category ?? 'Uncategorised') : null),
  };
};
