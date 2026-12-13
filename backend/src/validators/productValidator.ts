import type { ProductAvailability, ProductStatus, ProductVisibility } from '@shopsphere/shared';

// Checks for creating / editing a product. Only the fields listed here are ever saved:
// rating, reviews, sold, seller, slug and isActive can't be set from the request.
import { PRODUCT_AVAILABILITIES, PRODUCT_STATUSES, PRODUCT_VISIBILITIES } from '../models/Product.js';

export const MAX_PRICE = 10_000_000;
export const MAX_STOCK = 100_000;
export const MAX_HIGHLIGHTS = 8;
export const MAX_TAGS = 20;

/** The cleaned fields, named as the database stores them. The requests are in the contract: Create- and SellerProductRequest. */
export interface ProductInput {
  title: string;
  brand: string;
  category: string;
  subcategory: string;
  sku?: string;
  shortDescription: string;
  description: string;
  highlights: string[];
  tags: string[];
  price: number;
  oldPrice?: number;
  stock: number;
  lowStockThreshold: number;
  availability: ProductAvailability;
  image: string;
  // Admin only.
  costPrice?: number;
  isFeatured?: boolean;
  status?: ProductStatus;
  visibility?: ProductVisibility;
  isFlashSale?: boolean;
  isBestSeller?: boolean;
  isNewArrival?: boolean;
}

type Errors = Record<string, string>;

const str = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
const bool = (v: unknown) => v === true || v === 'true';
const isBlank = (v: unknown) => v === null || v === undefined || v === '';
const money = (n: number) => Math.round(n * 100) / 100;
const HTML_RE = /[<>{}$]/;
const SKU_RE = /^[A-Z0-9][A-Z0-9._-]{1,39}$/;
const TAG_RE = /^[\p{L}\p{N}][\p{L}\p{N} &+.'-]{0,29}$/u;

/**
 * The admin form names prices "regular" and "discount": the customer pays the discount
 * price when there is one. The product stores them as price (what's paid) and oldPrice
 * (the regular price, crossed out). Sellers' requests send price / oldPrice directly.
 */
export const normalizePricing = (body: Record<string, unknown>) => {
  if (body.regularPrice === undefined && body.discountPrice === undefined) return body;
  const { regularPrice, discountPrice, ...rest } = body;
  const hasDiscount = !isBlank(discountPrice);
  return {
    ...rest,
    price: hasDiscount ? discountPrice : regularPrice,
    oldPrice: hasDiscount ? regularPrice : null,
    // Remembered to word the error under the field the admin actually typed in.
    __adminPricing: true,
  };
};

/** Tags from a list or a comma-separated text: trimmed, lowercase, without repeats. */
const readTags = (v: unknown) => {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [];
  return [...new Set(raw.map((t) => str(t).toLowerCase()).filter(Boolean))];
};

/**
 * `partial`: an edit, where only the fields sent are checked and changed.
 * `canPromote`: an admin, who may also set promotions, featured, status, visibility and cost price.
 * `requireDescription`: the admin form requires a description; sellers' may be empty.
 */
export const validateProduct = (
  input: Record<string, unknown> = {},
  { partial = false, canPromote = false, requireDescription = false, categories = [] as string[] } = {},
) => {
  const body = normalizePricing(input);
  const adminPricing = body.__adminPricing === true;
  const errors: Errors = {};
  const data: Partial<ProductInput> = {};
  const has = (key: string) => !partial || body[key] !== undefined;

  if (has('title')) {
    const title = str(body.title);
    if (title.length < 3 || title.length > 120) errors.title = 'Product name must be 3–120 characters';
    else if (HTML_RE.test(title)) errors.title = 'Product name contains invalid characters';
    else data.title = title;
  }

  if (has('brand')) {
    const brand = str(body.brand);
    if (brand.length < 1 || brand.length > 40) errors.brand = 'Brand must be 1–40 characters';
    else if (HTML_RE.test(brand)) errors.brand = 'Brand contains invalid characters';
    else data.brand = brand;
  }

  if (has('category')) {
    const category = str(body.category).toLowerCase();
    if (!categories.includes(category)) errors.category = 'Choose a category from the list';
    else data.category = category;
  }

  if (body.subcategory !== undefined) {
    const subcategory = str(body.subcategory);
    if (subcategory.length > 60) errors.subcategory = 'Subcategory must be at most 60 characters';
    else if (HTML_RE.test(subcategory)) errors.subcategory = 'Subcategory contains invalid characters';
    else data.subcategory = subcategory;
  }

  if (body.sku !== undefined) {
    const sku = str(body.sku).toUpperCase();
    if (sku && !SKU_RE.test(sku)) errors.sku = 'SKU must be 2–40 letters, numbers, dots, dashes or underscores';
    // An empty SKU removes it.
    else data.sku = sku;
  }

  if (body.shortDescription !== undefined) {
    const short = str(body.shortDescription);
    if (short.length > 300) errors.shortDescription = 'Short description must be at most 300 characters';
    else if (HTML_RE.test(short)) errors.shortDescription = 'Short description contains invalid characters';
    else data.shortDescription = short;
  }

  if (has('description') || (requireDescription && !partial)) {
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    if (description.length > 3000) errors.description = 'Description must be at most 3000 characters';
    else if (requireDescription && description.length < 10) errors.description = 'Describe the product in at least 10 characters';
    else data.description = description;
  }

  if (has('highlights')) {
    const list = Array.isArray(body.highlights) ? body.highlights.map(str).filter(Boolean) : [];
    if (body.highlights !== undefined && !Array.isArray(body.highlights)) errors.highlights = 'Highlights must be a list';
    else if (list.length > MAX_HIGHLIGHTS) errors.highlights = `Add at most ${MAX_HIGHLIGHTS} highlights`;
    else if (list.some((h) => h.length > 120)) errors.highlights = 'Each highlight must be at most 120 characters';
    else data.highlights = list;
  }

  if (body.tags !== undefined) {
    const tags = readTags(body.tags);
    if (tags.length > MAX_TAGS) errors.tags = `Add at most ${MAX_TAGS} tags`;
    else if (tags.some((t) => !TAG_RE.test(t))) errors.tags = 'Tags must be 1–30 letters or numbers each';
    else data.tags = tags;
  }

  const priceField = adminPricing && !isBlank(body.oldPrice) ? 'discountPrice' : adminPricing ? 'regularPrice' : 'price';
  if (has('price')) {
    const price = num(body.price);
    if (!Number.isFinite(price) || price <= 0 || price > MAX_PRICE) errors[priceField] = 'Enter a price between ৳1 and ৳1,00,00,000';
    else data.price = money(price);
  }

  if (has('oldPrice') && !isBlank(body.oldPrice)) {
    const oldPrice = num(body.oldPrice);
    if (!Number.isFinite(oldPrice) || oldPrice <= 0 || oldPrice > MAX_PRICE) {
      errors[adminPricing ? 'regularPrice' : 'oldPrice'] = 'Enter a valid regular price';
    } else data.oldPrice = money(oldPrice);
  }

  if (has('stock')) {
    const stock = num(body.stock);
    if (!Number.isInteger(stock) || stock < 0 || stock > MAX_STOCK) errors.stock = `Stock must be a whole number from 0 to ${MAX_STOCK}`;
    else data.stock = stock;
  }

  if (body.lowStockThreshold !== undefined) {
    const threshold = num(body.lowStockThreshold);
    if (!Number.isInteger(threshold) || threshold < 0 || threshold > 10_000) {
      errors.lowStockThreshold = 'Low stock alert must be a whole number from 0 to 10000';
    } else data.lowStockThreshold = threshold;
  }

  if (body.availability !== undefined) {
    if (!PRODUCT_AVAILABILITIES.includes(body.availability as string)) errors.availability = 'Choose an availability from the list';
    else data.availability = body.availability as ProductAvailability;
  }

  // A photo link (sellers' form). The admin form uploads files instead.
  if (has('image') && !(canPromote && body.image === undefined)) {
    const image = str(body.image);
    let ok = false;
    try {
      const url = new URL(image);
      ok = (url.protocol === 'https:' || url.protocol === 'http:') && image.length <= 500;
    } catch {
      ok = false;
    }
    if (!ok) errors.image = 'Enter an image link starting with https://';
    else data.image = image;
  }

  if (canPromote) {
    for (const flag of ['isFlashSale', 'isBestSeller', 'isNewArrival', 'isFeatured'] as const) {
      if (body[flag] !== undefined) data[flag] = bool(body[flag]);
    }
    if (body.status !== undefined) {
      if (!PRODUCT_STATUSES.includes(body.status as string)) errors.status = 'Status must be active, draft or archived';
      else data.status = body.status as ProductStatus;
    }
    if (body.visibility !== undefined) {
      if (!PRODUCT_VISIBILITIES.includes(body.visibility as string)) errors.visibility = 'Visibility must be public or unlisted';
      else data.visibility = body.visibility as ProductVisibility;
    }
    if (body.costPrice !== undefined && !isBlank(body.costPrice)) {
      const cost = num(body.costPrice);
      if (!Number.isFinite(cost) || cost < 0 || cost > MAX_PRICE) errors.costPrice = 'Enter a valid cost price';
      else data.costPrice = money(cost);
    }
  }

  return {
    data,
    errors,
    /** Fields the request asks to clear (sent empty). */
    clear: {
      oldPrice: body.oldPrice === null || body.oldPrice === '',
      costPrice: canPromote && (body.costPrice === null || body.costPrice === ''),
      sku: data.sku === '',
    },
    priceField: adminPricing ? 'discountPrice' : 'oldPrice',
  };
};

/** The regular (crossed-out) price must be above the selling price. */
export const priceRuleError = (price?: number, oldPrice?: number | null, adminPricing = false) =>
  oldPrice && price && oldPrice <= price
    ? adminPricing
      ? 'Discount price must be lower than the regular price'
      : 'Regular price must be higher than the selling price'
    : '';
