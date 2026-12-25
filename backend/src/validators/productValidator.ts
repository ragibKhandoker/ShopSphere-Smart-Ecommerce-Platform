import type { AdminProductQuery, CreateProductRequest, ProductAvailability, ProductDeal, ProductSort, ProductStatus, ProductVisibility, SellerProductRequest, StockStatus } from '@shopsphere/shared';
import type { Request } from 'express';
import * as z from 'zod';
import { LOCAL_URL_PREFIX } from '../config/uploadConfig.ts';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { PRODUCT_AVAILABILITIES, PRODUCT_STATUSES, PRODUCT_VISIBILITIES } from '../models/Product.js';
import { loadCategoryTree } from '../services/categoryTree.ts';
import {
  ALWAYS,
  OBJECT_ID_RE,
  choice,
  choices,
  flag,
  formWithFiles,
  idInUrl,
  lineOfText,
  listInUrl,
  numeric,
  objectId,
  oneLine,
  onlySent,
  optionalInUrl,
  paging,
  refuseWith,
  searchText,
  sortOrder,
  webLink,
  wholeNumber,
  withoutTags,
} from './commonValidator.ts';

// What the product endpoints (/api/v1/products, /api/v1/admin/products) accept. Rating, reviews, sold,
// seller, slug and isActive are never read from a request: sending them is refused.

const MAX_PRICE = 10_000_000;
const MAX_STOCK = 100_000;
const MAX_HIGHLIGHTS = 8;
const MAX_TAGS = 20;

const SKU_RE = /^[A-Z0-9][A-Z0-9._-]{1,39}$/;
const TAG_RE = /^[\p{L}\p{N}][\p{L}\p{N} &+.'-]{0,29}$/u;

// ---------- Fields ----------

const money = (message: string) =>
  numeric(message)
    .transform((v) => Math.round(v * 100) / 100)
    .refine((v) => v <= MAX_PRICE, message);

const ENTER_PRICE = 'Enter a price between ৳1 and ৳1,00,00,000';
const ENTER_REGULAR = 'Enter a valid regular price';

const price = (message: string) => money(message).refine((v) => v > 0, message);

/** null or '' : no such price (an edit removes it). Left out: unchanged. */
const noneOr = <S extends z.ZodType>(schema: S) => z.preprocess((v) => (v === '' ? null : v), schema.nullable().optional());

const oneOf = <T extends string>(options: string[], message: string) => z.enum(options as [T, ...T[]], message);

const PICK_CATEGORY = 'Choose a category from the list';

/** The slug of an existing category. Hidden ones are for admins only: see productController. */
const category = z
  .string(PICK_CATEGORY)
  .overwrite((v) => oneLine(v).toLowerCase())
  .refine(async (slug) => (await loadCategoryTree()).bySlug.has(slug), PICK_CATEGORY);

const BAD_HIGHLIGHTS = 'Highlights must be a list';
const BAD_TAGS = 'Tags must be 1–30 letters or numbers each';

const description = z
  .string('Description must be a text')
  .overwrite(withoutTags)
  .trim()
  .max(3000, 'Description must be at most 3000 characters');

/** Fields sellers and admins share. */
/** The stock at which the seller is alerted. 0: only when it is sold out. */
export const lowStockLimit = wholeNumber(0, 10_000, 'Low stock alert must be a whole number from 0 to 10000');

const shared = {
  title: lineOfText('Product name', { min: 3, max: 120 }),
  // A brand of the brand list; null or '': no brand. Which ones this account may use: services/brands.ts.
  brandId: noneOr(objectId('Choose a brand from the list')),
  // Its name, instead of the id.
  brand: lineOfText('Brand', { max: 40 }).optional(),
  category,
  subcategory: lineOfText('Subcategory', { max: 60 }).optional(),
  // '' removes it.
  sku: z
    .string('SKU must be a text')
    .overwrite((v) => oneLine(v).toUpperCase())
    .refine((v) => !v || SKU_RE.test(v), 'SKU must be 2–40 letters, numbers, dots, dashes or underscores')
    .optional(),
  shortDescription: lineOfText('Short description', { max: 300 }).optional(),
  description,
  highlights: z
    .array(z.string('Each highlight must be a text').overwrite((v) => oneLine(withoutTags(v))).max(120, 'Each highlight must be at most 120 characters'), BAD_HIGHLIGHTS)
    // Without repeats, whatever their capitals.
    .transform((list) => list.filter((h, i) => h && list.findIndex((o) => o.toLowerCase() === h.toLowerCase()) === i))
    .refine((list) => list.length <= MAX_HIGHLIGHTS, `Add at most ${MAX_HIGHLIGHTS} highlights`),
  // A list, or text with commas. Lowercase, without repeats.
  tags: z
    .preprocess(
      (v) => (typeof v === 'string' ? v.split(',') : v),
      z
        .array(z.string(BAD_TAGS), BAD_TAGS)
        .transform((list) => [...new Set(list.map((t) => oneLine(t).toLowerCase()).filter(Boolean))])
        .refine((list) => list.length <= MAX_TAGS, `Add at most ${MAX_TAGS} tags`)
        .refine((list) => list.every((t) => TAG_RE.test(t)), BAD_TAGS),
    )
    .optional(),
  stock: wholeNumber(0, MAX_STOCK, `Stock must be a whole number from 0 to ${MAX_STOCK}`),
  lowStockThreshold: lowStockLimit.optional(),
  availability: oneOf<ProductAvailability>(PRODUCT_AVAILABILITIES, 'Choose an availability from the list').optional(),
  // What the customer pays, and the regular (crossed-out) price.
  price: price(ENTER_PRICE),
  oldPrice: noneOr(price(ENTER_REGULAR)),
};

const PHOTO_LINK = 'Enter an image link starting with https://';
const photoLink = webLink(PHOTO_LINK);
/** A photo an admin uploaded to this server. A seller's edit may send it back, not choose one: see updateProduct. */
const uploadedPhoto = z.string(PHOTO_LINK).max(200, PHOTO_LINK).refine((v) => v.startsWith(`${LOCAL_URL_PREFIX}/`), PHOTO_LINK);

// Odd-price detection (docs/PRICE_ANOMALY.md): why the price is unusual, when the price check asked. Admins read it.
const priceExplanation = z
  .string('The price explanation must be a text')
  .overwrite((v) => oneLine(withoutTags(v)))
  .max(1000, 'The price explanation can be at most 1000 characters')
  .optional();

const sellerFields = { ...shared, image: photoLink, priceExplanation } satisfies Record<keyof SellerProductRequest, z.ZodType>;

const promotion = flag('Choose yes or no').optional();

/** Five years: far enough for any deal, near enough to catch a mistyped year. */
const DEAL_MAX_MS = 5 * 365 * 86_400_000;
const DEAL_END = 'Enter when the flash deal ends as a date and time';

// When the flash deal ends: an ISO time (the form sends the admin's local time with its offset). It may be in
// the past: an ended deal simply stops being shown, and saving the product again mustn't fail because of it.
const dealEnd = noneOr(
  z
    .string(DEAL_END)
    .trim()
    .pipe(z.iso.datetime({ offset: true, message: DEAL_END }))
    .transform((v) => new Date(v))
    .refine((d) => Math.abs(d.getTime() - Date.now()) <= DEAL_MAX_MS, 'The flash deal must end within the next five years'),
);

// Search engines and shared links (docs/SEO.md). Admins only: a seller's request with these is refused.
const CANONICAL = 'Enter the address of a page of this shop, like /product/name or /category/name';
const BAD_KEYWORDS = 'Keywords must be 1–40 characters each';

/** Any text but '' : that one removes it, as null does. */
const seoLine = (label: string, max: number) => noneOr(lineOfText(label, { max }));

const seoFields = {
  seoTitle: seoLine('SEO title', 70),
  seoDescription: seoLine('SEO description', 170),
  seoImage: noneOr(webLink('Enter an image link starting with https://').refine((v) => v.startsWith('https://'), 'Enter an image link starting with https://')),
  // A path, so it can never point to another website. That the page exists: services/seo/canonical.service.ts.
  canonicalPath: noneOr(
    z
      .string(CANONICAL)
      .trim()
      .toLowerCase()
      .max(200, CANONICAL)
      .regex(/^\/(?:product\/[a-z\d]+(?:-[a-z\d]+)*|category(?:\/[a-z\d]+(?:-[a-z\d]+)*)+)$/, CANONICAL),
  ),
  seoKeywords: z
    .array(z.string(BAD_KEYWORDS), BAD_KEYWORDS)
    .transform((list) => [...new Set(list.map((t) => oneLine(withoutTags(t)).toLowerCase()).filter(Boolean))])
    .refine((list) => list.length <= 10, 'Add at most 10 keywords')
    .refine((list) => list.every((t) => t.length <= 40), BAD_KEYWORDS)
    .optional(),
};

const adminFields = {
  ...shared,
  // The admin form uploads files instead of sending a link.
  image: photoLink.optional(),
  // The form names the prices "regular" and "discount": see sellingPrice.
  price: shared.price.optional(),
  regularPrice: price(ENTER_PRICE).optional(),
  discountPrice: noneOr(price(ENTER_PRICE)),
  costPrice: noneOr(money('Enter a valid cost price').refine((v) => v >= 0, 'Enter a valid cost price')),
  isFeatured: promotion,
  isFlashSale: promotion,
  flashSaleEndsAt: dealEnd,
  isBestSeller: promotion,
  isNewArrival: promotion,
  status: oneOf<ProductStatus>(PRODUCT_STATUSES, 'Status must be active, draft or archived').optional(),
  visibility: oneOf<ProductVisibility>(PRODUCT_VISIBILITIES, 'Visibility must be public or unlisted').optional(),
  ...seoFields,
  // Which photos, in what order. Checked against the uploaded files and the product's own photos
  // in utils/productImages.ts.
  imageLayout: z.unknown().optional(),
  // (Admins' prices aren't checked by the odd-price detection: no price explanation.)
} satisfies Record<keyof CreateProductRequest | Exclude<keyof SellerProductRequest, 'priceExplanation'>, z.ZodType>;

// ---------- Prices ----------

interface Prices {
  price?: number;
  oldPrice?: number | null;
  regularPrice?: number;
  discountPrice?: number | null;
}

const usesFormPrices = (p: Prices) => p.regularPrice !== undefined || p.discountPrice !== undefined;

/**
 * The customer pays the discount price when there is one. The product stores that as `price`, and
 * the regular price, crossed out, as `oldPrice`.
 */
const sellingPrice = (p: Prices): Pick<Prices, 'price' | 'oldPrice'> => {
  if (!usesFormPrices(p)) return { price: p.price, oldPrice: p.oldPrice };
  return p.discountPrice == null ? { price: p.regularPrice, oldPrice: null } : { price: p.discountPrice, oldPrice: p.regularPrice };
};

/**
 * An edit may send only one of the form's prices: the other one stays as it is saved. So removing the discount goes
 * back to the regular price, and a new regular price keeps the discount.
 */
export const editedPrices = (sent: Pick<Prices, 'regularPrice' | 'discountPrice'>, saved: { price: number; oldPrice?: number | null }) => {
  const discounted = Boolean(saved.oldPrice && saved.oldPrice > saved.price);
  return sellingPrice({
    regularPrice: sent.regularPrice ?? (discounted ? saved.oldPrice! : saved.price),
    discountPrice: sent.discountPrice === undefined && discounted ? saved.price : sent.discountPrice,
  });
};

/** The regular (crossed-out) price must be above the selling price. */
export const priceRuleError = (price?: number, oldPrice?: number | null, formPrices = false) => {
  if (!oldPrice || !price || oldPrice > price) return '';
  return formPrices ? 'Discount price must be lower than the regular price' : 'Regular price must be higher than the selling price';
};

const priceRules = (prices: Prices, ctx: z.RefinementCtx, creating: boolean) => {
  const { price, oldPrice } = sellingPrice(prices);
  if (creating && price === undefined) {
    ctx.addIssue({ code: 'custom', path: [prices.discountPrice === undefined ? 'price' : 'regularPrice'], message: ENTER_PRICE });
  }
  if (creating && prices.discountPrice != null && prices.regularPrice === undefined) {
    ctx.addIssue({ code: 'custom', path: ['regularPrice'], message: ENTER_PRICE });
  }
  const formPrices = usesFormPrices(prices);
  // A price that isn't a number already has its own error.
  const problem = typeof price === 'number' && typeof oldPrice === 'number' && priceRuleError(price, oldPrice, formPrices);
  if (problem) ctx.addIssue({ code: 'custom', path: [formPrices ? 'discountPrice' : 'oldPrice'], message: problem });
};

// ---------- What the controller gets ----------

/**
 * The fields to save, named as the database stores them, apart from what only the controller can
 * finish: the photo order, and the prices of an edit (which need the saved ones: editedPrices). formPrices: the
 * form's own prices as sent, null when it used `price` and `oldPrice`.
 * In an edit, null (or '' for the SKU) removes a value and a field that isn't there stays as it is.
 */
const toProduct = <T extends Prices & { imageLayout?: unknown }>({ imageLayout, regularPrice, discountPrice, price, oldPrice, ...rest }: T) => {
  const prices = { regularPrice, discountPrice, price, oldPrice };
  return { product: onlySent({ ...rest, ...sellingPrice(prices) }), imageLayout, formPrices: usesFormPrices(prices) ? { regularPrice, discountPrice } : null };
};

const UNREADABLE = 'The product data could not be read';

const onCreate = (prices: Prices, ctx: z.RefinementCtx) => priceRules(prices, ctx, true);
const onEdit = (prices: Prices, ctx: z.RefinementCtx) => priceRules(prices, ctx, false);

const defaults = { description: description.default(''), highlights: shared.highlights.default([]) };
// The admin form asks for a description; sellers and links may leave it empty.
const SHORT_DESCRIPTION = 'Describe the product in at least 10 characters';
const describedFields = { ...adminFields, ...defaults, description: z.string(SHORT_DESCRIPTION).trim().min(10, SHORT_DESCRIPTION).pipe(description) };

const updateByAdmin = formWithFiles(z.strictObject(adminFields).partial().superRefine(onEdit, ALWAYS).transform(toProduct), UNREADABLE);
const createByAdmin = formWithFiles(z.strictObject({ ...adminFields, ...defaults }).superRefine(onCreate, ALWAYS).transform(toProduct), UNREADABLE);
const createByAdminForm = formWithFiles(z.strictObject(describedFields).superRefine(onCreate, ALWAYS).transform(toProduct), UNREADABLE);
// Sellers can't set the admin's fields (featured, status, cost price…): those are refused.
const updateBySeller = z.strictObject({ ...sellerFields, image: z.union([photoLink, uploadedPhoto], PHOTO_LINK) }).partial().superRefine(onEdit, ALWAYS).transform(toProduct);
const createBySeller = z.strictObject({ ...sellerFields, ...defaults }).superRefine(onCreate, ALWAYS).transform(toProduct);

/** The product fields of a request, checked and cleaned. */
export type ProductChanges = z.output<typeof updateByAdmin>;

const isAdmin = (req: Request) => (req as Request & { user: AuthUser }).user.role === 'admin';

const inUrl = z.object({ id: idInUrl('Invalid product id', 'INVALID_PRODUCT_ID') });

// Both are picked per request, so they go after authMiddleware and the photo upload.

// POST /api/v1/products
export const createProductRequest = (req: Request): { body: z.ZodType<ProductChanges> } => ({
  body: !isAdmin(req) ? createBySeller : req.is('multipart/form-data') ? createByAdminForm : createByAdmin,
});

// PUT /api/v1/products/:id   Only the fields sent are changed.
export const updateProductRequest = (req: Request): { params: typeof inUrl; body: z.ZodType<ProductChanges> } => ({
  params: inUrl,
  body: isAdmin(req) ? updateByAdmin : updateBySeller,
});

// DELETE /api/v1/products/:id and GET /api/v1/admin/products/:id
export const productRequest = { params: inUrl };

/** A product's id or its slug. */
const PRODUCT_REF_RE = /^(?:[a-f\d]{24}|[a-z\d]+(?:-[a-z\d]+)*)$/;

// GET /api/v1/products/:id   An id, or the slug in shared links. To customers, a malformed one is a product that doesn't exist.
export const productPageRequest = {
  params: z.object({
    id: z
      .string('Product not found')
      .toLowerCase()
      .refine((v) => v.length <= 120 && PRODUCT_REF_RE.test(v), { error: 'Product not found', ...refuseWith('PRODUCT_NOT_FOUND', 404) }),
  }),
};

// ---------- Lists ----------

export const SHOP_SORTS = ['relevance', 'price_asc', 'price_desc', 'newest', 'popular', 'rating', 'discount'] as const satisfies readonly ProductSort[];
const STOCKS = ['in_stock', 'low_stock', 'out_of_stock'] as const satisfies readonly StockStatus[];
const DEALS = ['sale', 'flash', 'featured', 'best', 'new'] as const satisfies readonly ProductDeal[];
export const SORT_FIELDS = ['price', 'newest', 'popularity', 'rating'] as const;

const MAX_BRANDS = 30;
const MAX_CATEGORIES = 30;

const amount = (name: string) => {
  const message = `${name} must be a number, 0 or more`;
  return optionalInUrl(z.string(message).trim().transform(Number).pipe(z.number(message).min(0, message)).optional());
};

const RATING = 'rating must be a number from 0 to 5';
const yesOrNo = (name: string) => optionalInUrl(flag(`${name} must be true or false`).optional());

/** The filters and sorting every product list understands. */
const filterFields = {
  // Slugs. On a category's own page they narrow it down to some of its sub-categories.
  category: listInUrl('category must be a category', MAX_CATEGORIES).transform((list) => list.map((slug) => slug.toLowerCase())),
  minPrice: amount('minPrice'),
  maxPrice: amount('maxPrice'),
  // brand=Apple&brand=Samsung, or brand=Apple,Samsung. A single value is tried whole as well, for a
  // brand name that contains a comma.
  brand: z
    .union([z.string().transform((v) => [v, ...v.split(',')]), z.array(z.string())], 'brand must be a brand name')
    .default([])
    .transform((list) => [...new Set(list.map((b) => b.trim()).filter(Boolean))].slice(0, MAX_BRANDS)),
  rating: optionalInUrl(z.string(RATING).trim().transform(Number).pipe(z.number(RATING).min(0, RATING).max(5, RATING)).optional()),
  stock: choices('stock', STOCKS),
  // The same as stock=in_stock.
  inStock: yesOrNo('inStock'),
  deal: choices('deal', DEALS),
  sort: optionalInUrl(z.enum(SHOP_SORTS, `sort must be one of: ${SHOP_SORTS.join(', ')}`).optional()),
  // The older way to sort; it wins over `sort`.
  sortBy: optionalInUrl(z.enum(SORT_FIELDS, `sortBy must be one of: ${SORT_FIELDS.join(', ')}`).optional()),
  sortOrder,
};

const withPriceRange = <S extends z.ZodType<{ minPrice?: number; maxPrice?: number }>>(query: S) =>
  query.refine(({ minPrice, maxPrice }) => minPrice === undefined || maxPrice === undefined || minPrice <= maxPrice, {
    error: 'minPrice can’t be higher than maxPrice',
    path: ['minPrice'],
  });

/** The query of a category's products. */
export const productFilterQuery = (defaultLimit: number) =>
  withPriceRange(z.object({ ...filterFields, ...paging(defaultLimit, 100) }));

export type ProductFilterQuery = z.output<ReturnType<typeof productFilterQuery>>;

// GET /api/v1/products
export const listProductsRequest = {
  query: withPriceRange(
    z.object({
      search: searchText,
      flashSale: yesOrNo('flashSale'),
      bestSeller: yesOrNo('bestSeller'),
      newArrival: yesOrNo('newArrival'),
      featured: yesOrNo('featured'),
      // Saved by a browser, maybe long ago: entries that can't be an id are skipped.
      ids: z
        .string('ids must be a list of product ids with commas')
        .transform((v) =>
          v
            .split(',')
            .map((id) => id.trim())
            .filter((id) => OBJECT_ID_RE.test(id))
            .slice(0, 100),
        )
        .optional(),
      // Also send what the filter panel shows. Left out by lists without one.
      facets: yesOrNo('facets'),
      ...filterFields,
      ...paging(50, 100),
    }),
  ),
};

// GET /api/v1/stores/:slug/products
export const storeProductQuery = withPriceRange(
  z.object({ search: searchText, facets: yesOrNo('facets'), ...filterFields, ...paging(24, 100) }),
);

// GET /api/v1/products/search-suggestions
export const suggestionsRequest = {
  query: z.object({ search: searchText, category: filterFields.category, limit: paging(8, 10).limit }),
};

const STATUS_FILTERS = ['all', 'active', 'draft', 'archived'] as const satisfies readonly AdminProductQuery['status'][];
const STOCK_FILTERS = ['all', 'in_stock', 'low_stock', 'out_of_stock'] as const satisfies readonly AdminProductQuery['stock'][];
export const ADMIN_SORTS = ['newest', 'oldest', 'name', 'price_asc', 'price_desc', 'stock_asc', 'stock_desc'] as const;

// GET /api/v1/admin/products
export const listAdminProductsRequest = {
  query: z.object({
    search: searchText,
    status: choice('status', STATUS_FILTERS, 'all'),
    stock: choice('stock', STOCK_FILTERS, 'all'),
    category: optionalInUrl(z.string('category must be one category').toLowerCase().optional()),
    sort: choice('sort', ADMIN_SORTS, 'newest'),
    ...paging(10),
  }),
};
