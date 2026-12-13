import type { FilterValues, ProductDeal, ProductSort, StockStatus } from '../types/filters.ts';
import { formatPrice } from './format.js';

// The filters, the order and the page number live in the URL, so a filtered page can be shared,
// reloaded and reached with the Back button:
//
//   /shop?q=phone&category=phones,audio&brand=Apple&brand=Samsung&min=1000&max=50000
//        &rating=4&stock=in_stock&deal=sale&sort=price_asc&page=2

export const SORT_OPTIONS: { value: ProductSort; label: string }[] = [
  { value: 'relevance', label: 'Relevance' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'price_desc', label: 'Price: high to low' },
  { value: 'newest', label: 'Newest arrivals' },
  { value: 'popular', label: 'Best selling' },
  { value: 'rating', label: 'Top rated' },
  { value: 'discount', label: 'Biggest discounts' },
];

export const DEAL_LABELS: Record<ProductDeal, string> = {
  sale: 'On sale',
  flash: 'Flash deals',
  featured: 'Featured products',
  best: 'Best sellers',
  new: 'New arrivals',
};

export const STOCK_LABELS: Record<StockStatus, string> = {
  in_stock: 'In stock',
  low_stock: 'Low stock',
  out_of_stock: 'Out of stock',
};

export const RATINGS = ['4', '3', '2', '1'];

export const NO_FILTERS: FilterValues = { category: [], brand: [], minPrice: '', maxPrice: '', rating: '', stock: [], deal: [] };

export const keysOf = <K extends string>(labels: Record<K, string>) => Object.keys(labels) as K[];

const list = (p: URLSearchParams, name: string) => [...new Set((p.get(name) ?? '').split(',').filter(Boolean))];
const price = (text: string | null) => (text && /^\d{1,8}$/.test(text) ? text : '');

/** What the URL asks for. Parts of an old or mistyped link that mean nothing are left out, not an error. */
export const readFilters = (p: URLSearchParams): FilterValues => {
  const [minPrice, maxPrice] = [price(p.get('min')), price(p.get('max'))];
  const backwards = minPrice !== '' && maxPrice !== '' && Number(minPrice) > Number(maxPrice);
  const rating = Number(p.get('rating'));
  const stock = list(p, 'stock');
  const deal = list(p, 'deal');
  return {
    category: list(p, 'category'),
    brand: [...new Set(p.getAll('brand').filter(Boolean))],
    minPrice: backwards ? maxPrice : minPrice,
    maxPrice: backwards ? minPrice : maxPrice,
    rating: rating > 0 && rating <= 5 ? String(rating) : '',
    // "in": links from before there were more choices.
    stock: keysOf(STOCK_LABELS).filter((s) => stock.includes(s) || (s === 'in_stock' && stock.includes('in'))),
    deal: keysOf(DEAL_LABELS).filter((d) => deal.includes(d)),
  };
};

export const readSort = (p: URLSearchParams): ProductSort => {
  // "price-asc": links from before both pages used the same names.
  const wanted = (p.get('sort') ?? '').replace('-', '_');
  return SORT_OPTIONS.find((s) => s.value === wanted)?.value ?? 'relevance';
};

export const readPage = (p: URLSearchParams) => Math.min(10_000, Math.max(1, Math.floor(Number(p.get('page'))) || 1));

/** The URL after some filters (or the order) changed: everything else stays, and it is page 1 again. */
export const changeFilters = (p: URLSearchParams, changes: Partial<FilterValues> & { sort?: ProductSort }) => {
  const next = new URLSearchParams(p);
  const put = (name: string, value: string | string[] | undefined) => {
    if (value === undefined) return;
    const text = [value].flat().join(',');
    if (text) next.set(name, text);
    else next.delete(name);
  };
  put('category', changes.category);
  put('min', changes.minPrice);
  put('max', changes.maxPrice);
  put('rating', changes.rating);
  put('stock', changes.stock);
  put('deal', changes.deal);
  put('sort', changes.sort === 'relevance' ? '' : changes.sort);
  if (changes.brand) {
    // One parameter each: a brand name may contain a comma.
    next.delete('brand');
    for (const b of changes.brand) next.append('brand', b);
  }
  next.delete('page');
  return next;
};

const priceText = (min: string, max: string) => {
  if (!max) return `From ${formatPrice(min)}`;
  if (!min) return `Up to ${formatPrice(max)}`;
  return `${formatPrice(min)} – ${formatPrice(max)}`;
};

export interface FilterChip {
  key: string;
  label: string;
  /** What removing it changes. */
  without: Partial<FilterValues>;
}

/** One chip per choice. `categoryName`: the name of a slug, when it is known. */
export const filterChips = (v: FilterValues, categoryName: (slug: string) => string | undefined = () => undefined): FilterChip[] => [
  ...v.category.map((c) => ({ key: `category-${c}`, label: categoryName(c) ?? c, without: { category: v.category.filter((x) => x !== c) } })),
  ...v.brand.map((b) => ({ key: `brand-${b}`, label: b, without: { brand: v.brand.filter((x) => x !== b) } })),
  ...(v.minPrice || v.maxPrice ? [{ key: 'price', label: priceText(v.minPrice, v.maxPrice), without: { minPrice: '', maxPrice: '' } }] : []),
  ...(v.rating ? [{ key: 'rating', label: `${v.rating}★ & up`, without: { rating: '' } }] : []),
  ...v.stock.map((s) => ({ key: `stock-${s}`, label: STOCK_LABELS[s], without: { stock: v.stock.filter((x) => x !== s) } })),
  ...v.deal.map((d) => ({ key: `deal-${d}`, label: DEAL_LABELS[d], without: { deal: v.deal.filter((x) => x !== d) } })),
];
