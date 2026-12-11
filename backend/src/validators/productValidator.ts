// Checks for creating / editing a product. Only the fields listed here are ever saved:
// rating, reviews, sold, seller and isActive can't be set from the request.

export const MAX_PRICE = 10_000_000;
export const MAX_STOCK = 100_000;
export const MAX_HIGHLIGHTS = 8;

export interface ProductInput {
  title: string;
  brand: string;
  category: string;
  description: string;
  highlights: string[];
  price: number;
  oldPrice?: number;
  stock: number;
  image: string;
  // Store-wide promotions: admin only.
  isFlashSale?: boolean;
  isBestSeller?: boolean;
  isNewArrival?: boolean;
}

type Errors = Record<string, string>;

const str = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
const HTML_RE = /[<>{}$]/;

/**
 * `partial`: an edit, where only the fields sent are checked and changed.
 * `canPromote`: admins may also set the flash sale / best seller / new arrival flags.
 */
export const validateProduct = (
  body: Record<string, unknown> = {},
  { partial = false, canPromote = false, categories = [] as string[] } = {},
) => {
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

  if (has('description')) {
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    if (description.length > 3000) errors.description = 'Description must be at most 3000 characters';
    else data.description = description;
  }

  if (has('highlights')) {
    const list = Array.isArray(body.highlights) ? body.highlights.map(str).filter(Boolean) : [];
    if (body.highlights !== undefined && !Array.isArray(body.highlights)) errors.highlights = 'Highlights must be a list';
    else if (list.length > MAX_HIGHLIGHTS) errors.highlights = `Add at most ${MAX_HIGHLIGHTS} highlights`;
    else if (list.some((h) => h.length > 120)) errors.highlights = 'Each highlight must be at most 120 characters';
    else data.highlights = list;
  }

  if (has('price')) {
    const price = num(body.price);
    if (!Number.isFinite(price) || price <= 0 || price > MAX_PRICE) errors.price = 'Enter a price between ৳1 and ৳1,00,00,000';
    else data.price = Math.round(price * 100) / 100;
  }

  if (has('oldPrice') && body.oldPrice !== null && body.oldPrice !== '' && body.oldPrice !== undefined) {
    const oldPrice = num(body.oldPrice);
    if (!Number.isFinite(oldPrice) || oldPrice <= 0 || oldPrice > MAX_PRICE) errors.oldPrice = 'Enter a valid regular price';
    else data.oldPrice = Math.round(oldPrice * 100) / 100;
  }

  if (has('stock')) {
    const stock = num(body.stock);
    if (!Number.isInteger(stock) || stock < 0 || stock > MAX_STOCK) errors.stock = `Stock must be a whole number from 0 to ${MAX_STOCK}`;
    else data.stock = stock;
  }

  if (has('image')) {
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
    for (const flag of ['isFlashSale', 'isBestSeller', 'isNewArrival'] as const) {
      if (body[flag] !== undefined) data[flag] = body[flag] === true;
    }
  }

  return { data, errors };
};

/** The regular (crossed-out) price must be above the selling price. */
export const priceRuleError = (price?: number, oldPrice?: number | null) =>
  oldPrice && price && oldPrice <= price ? 'Regular price must be higher than the selling price' : '';
