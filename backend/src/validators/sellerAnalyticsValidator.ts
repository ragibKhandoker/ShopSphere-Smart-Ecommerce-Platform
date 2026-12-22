import type {
  AnalyticsExportSection,
  AnalyticsRange,
  BestSellerSort,
  CancelInitiator,
  CategoryLevel,
  CategorySort,
  DiscoveryDevice,
  DiscoveryExportSection,
  FailedSearchSort,
  LocationLevel,
  LocationSort,
  ProductViewSort,
  ProductViewSource,
  PromotionFilter,
  ReturnStatus,
  TopProductSort,
  TopSellerSort,
  WishlistAnalyticsSort,
} from '@shopsphere/shared';
import * as z from 'zod';
import { MAX_CUSTOM_DAYS } from '../services/sellerAnalytics.ts';
import { dayOf, DAY_MS } from '../utils/days.ts';
import { RETURN_STATUSES } from '../models/Order.ts';
import { choice, listInUrl, OBJECT_ID_RE, objectId, optionalInUrl, paging } from './commonValidator.ts';

// GET /api/v1/seller/analytics/* (docs/SELLER_ANALYTICS.md). Whose analytics they are comes only from the access token:
// there is no seller id to send. Strict: a filter the page doesn't know is refused.

export const ANALYTICS_RANGES = ['today', 'yesterday', '7d', '30d', '90d', 'this_month', 'last_month', 'this_year', 'custom'] as const satisfies readonly AnalyticsRange[];
export const TOP_PRODUCT_SORTS = ['revenue', 'units', 'orders'] as const satisfies readonly TopProductSort[];

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const day = (name: string) =>
  optionalInUrl(
    z
      .string(`${name} must be a date like 2026-12-31`)
      .regex(DAY_RE, `${name} must be a date like 2026-12-31`)
      .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), `${name} must be a real date`)
      .optional(),
  );

const fields = {
  range: choice('range', ANALYTICS_RANGES, '30d'),
  from: day('from'),
  to: day('to'),
};

type Fields = { range: AnalyticsRange; from?: string; to?: string };

const checked = <S extends z.ZodType<Fields>>(schema: S) =>
  schema.superRefine((q, ctx) => {
    if (q.range !== 'custom') {
      if (q.from || q.to) ctx.addIssue({ code: 'custom', message: 'from and to are only for range=custom', path: [q.from ? 'from' : 'to'] });
      return;
    }
    if (!q.from || !q.to) {
      ctx.addIssue({ code: 'custom', message: 'A custom range needs both from and to', path: [q.from ? 'to' : 'from'] });
      return;
    }
    if (q.from > q.to) ctx.addIssue({ code: 'custom', message: 'The first day must not be after the last one', path: ['from'] });
    if (q.to > dayOf(Date.now())) ctx.addIssue({ code: 'custom', message: 'The last day can’t be in the future', path: ['to'] });
    const days = (Date.parse(`${q.to}T00:00:00Z`) - Date.parse(`${q.from}T00:00:00Z`)) / DAY_MS + 1;
    if (days > MAX_CUSTOM_DAYS) ctx.addIssue({ code: 'custom', message: `A custom range can be at most ${MAX_CUSTOM_DAYS} days`, path: ['from'] });
  });

// overview, sales, orders, financial-breakdown, recent-orders
export const analyticsRequest = { query: checked(z.strictObject(fields)) };
export type AnalyticsFilters = z.output<typeof analyticsRequest.query>;

// top-products
export const topProductsRequest = { query: checked(z.strictObject({ ...fields, sort: choice('sort', TOP_PRODUCT_SORTS, 'revenue') })) };

// ---------- Advanced analytics ----------

export const CATEGORY_SORTS = ['revenue', 'units', 'orders', 'average'] as const satisfies readonly CategorySort[];
export const CATEGORY_LEVELS = ['main', 'exact'] as const satisfies readonly CategoryLevel[];
export const LOCATION_LEVELS = ['division', 'district', 'city'] as const satisfies readonly LocationLevel[];
export const LOCATION_SORTS = ['orders', 'revenue', 'customers'] as const satisfies readonly LocationSort[];
export const EXPORT_SECTIONS = [
  'categories',
  'busy-hours',
  'locations',
  'customers',
  'best-sellers',
  'top-sellers',
  'cancellations',
  'returns',
  'promotions',
] as const satisfies readonly AnalyticsExportSection[];

/** A place name to filter by: letters, digits, spaces and a little punctuation. */
const place = (name: string) =>
  optionalInUrl(
    z
      .string(`${name} must be text`)
      .trim()
      .max(60, `${name} is too long`)
      .regex(/^[\p{L}\p{M}\p{N} .,'’()-]+$/u, `${name} has characters a place name can't have`)
      .optional(),
  );

const categoryFields = { sort: choice('sort', CATEGORY_SORTS, 'revenue'), level: choice('level', CATEGORY_LEVELS, 'main') };
const locationFields = {
  groupBy: choice('groupBy', LOCATION_LEVELS, 'district'),
  sort: choice('sort', LOCATION_SORTS, 'orders'),
  division: place('division'),
  district: place('district'),
  city: place('city'),
};

// categories
export const categoryAnalyticsRequest = { query: checked(z.strictObject({ ...fields, ...categoryFields })) };
// locations
export const locationAnalyticsRequest = { query: checked(z.strictObject({ ...fields, ...locationFields, ...paging(10, 50) })) };
// busy-hours, customer-growth: the period only (analyticsRequest).

// ---------- Performance analytics (docs/SELLER_PERFORMANCE_ANALYTICS.md) ----------

export const BEST_SELLER_SORTS = ['units', 'revenue', 'orders', 'growth'] as const satisfies readonly BestSellerSort[];
export const TOP_SELLER_SORTS = ['revenue', 'units', 'orders', 'return_rate', 'growth'] as const satisfies readonly TopSellerSort[];
export const CANCEL_INITIATORS = ['customer', 'seller', 'admin'] as const satisfies readonly CancelInitiator[];
export const PROMOTION_FILTERS = ['all', 'coupon', 'campaign'] as const satisfies readonly PromotionFilter[];

const idFilter = (name: string) => optionalInUrl(objectId(`${name} must be an id`).optional());
const filterFields = { product: idFilter('product'), category: idFilter('category') };

// best-sellers, top-sellers
export const bestSellersRequest = { query: checked(z.strictObject({ ...fields, sort: choice('sort', BEST_SELLER_SORTS, 'units'), category: filterFields.category, ...paging(10, 50) })) };
export const topSellersRequest = { query: checked(z.strictObject({ ...fields, sort: choice('sort', TOP_SELLER_SORTS, 'revenue'), category: filterFields.category, ...paging(10, 50) })) };
// product-trends: up to 5 of the shop's products.
export const productTrendsRequest = {
  query: checked(
    z.strictObject({
      ...fields,
      products: listInUrl('products must be product ids', 5)
        .refine((list) => list.length > 0, 'Choose at least one product')
        .refine((list) => list.every((id) => OBJECT_ID_RE.test(id)), 'products must be product ids')
        .transform((list) => list.map((id) => id.toLowerCase())),
    }),
  ),
};
// cancellations
export const cancellationAnalyticsRequest = {
  query: checked(z.strictObject({ ...fields, ...filterFields, by: optionalInUrl(z.enum(CANCEL_INITIATORS, `by must be one of: ${CANCEL_INITIATORS.join(', ')}`).optional()) })),
};
// returns
export const returnAnalyticsRequest = {
  query: checked(
    z.strictObject({ ...fields, ...filterFields, status: optionalInUrl(z.enum(RETURN_STATUSES as unknown as [ReturnStatus, ...ReturnStatus[]], `status must be one of: ${RETURN_STATUSES.join(', ')}`).optional()) }),
  ),
};
// promotions
export const promotionAnalyticsRequest = { query: checked(z.strictObject({ ...fields, type: choice('type', PROMOTION_FILTERS, 'all') })) };

// export: one section as CSV, with that section's own filters.
export const analyticsExportRequest = {
  query: checked(
    z.strictObject({
      ...fields,
      section: optionalInUrl(z.enum(EXPORT_SECTIONS, `section must be one of: ${EXPORT_SECTIONS.join(', ')}`)),
      sort: optionalInUrl(
        z.enum([...new Set([...CATEGORY_SORTS, ...LOCATION_SORTS, ...BEST_SELLER_SORTS, ...TOP_SELLER_SORTS])] as [string, ...string[]], 'sort is not one of the choices').optional(),
      ),
      level: categoryFields.level,
      groupBy: locationFields.groupBy,
      division: locationFields.division,
      district: locationFields.district,
      city: locationFields.city,
      ...filterFields,
      by: optionalInUrl(z.enum(CANCEL_INITIATORS, `by must be one of: ${CANCEL_INITIATORS.join(', ')}`).optional()),
      status: optionalInUrl(z.enum(RETURN_STATUSES as unknown as [ReturnStatus, ...ReturnStatus[]], `status must be one of: ${RETURN_STATUSES.join(', ')}`).optional()),
      type: choice('type', PROMOTION_FILTERS, 'all'),
    }),
  ),
};

// ---------- Product discovery analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md) ----------

export const FAILED_SEARCH_SORTS = ['frequent', 'recent', 'growth'] as const satisfies readonly FailedSearchSort[];
export const PRODUCT_VIEW_SORTS = ['views', 'least', 'unique', 'growth', 'conversion', 'wishlist'] as const satisfies readonly ProductViewSort[];
export const WISHLIST_SORTS = ['active', 'least', 'growth', 'additions', 'sales', 'stock'] as const satisfies readonly WishlistAnalyticsSort[];
/** The discovery pages also offer all time ('all'): from the first event still kept. */
export const DISCOVERY_RANGES = [...ANALYTICS_RANGES, 'all'] as const satisfies readonly AnalyticsRange[];
export const DISCOVERY_SECTIONS = ['failed-searches', 'product-views', 'wishlists'] as const satisfies readonly DiscoveryExportSection[];
const DEVICES = ['desktop', 'mobile', 'tablet'] as const satisfies readonly DiscoveryDevice[];
const SOURCES = ['search', 'category', 'home', 'recommendation', 'wishlist', 'store', 'campaign', 'direct', 'other'] as const satisfies readonly ProductViewSource[];

const optionalChoice = <T extends readonly [string, ...string[]]>(name: string, options: T) =>
  optionalInUrl(z.enum(options, `${name} must be one of: ${options.join(', ')}`).optional());
/** Part of a search, to find rows by. */
const searchFilter = optionalInUrl(z.string('q must be text').trim().max(80, 'q can be at most 80 characters').optional());

/** The period fields of the discovery routes: the others', plus range=all. */
const discoveryFields = { ...fields, range: choice('range', DISCOVERY_RANGES, '30d') };

const searchFields = { category: filterFields.category, q: searchFilter, device: optionalChoice('device', DEVICES) };
const viewFields = { ...filterFields, device: optionalChoice('device', DEVICES), source: optionalChoice('source', SOURCES) };

// product-discovery-overview (also the admins' product-overview): the period only.
export const discoveryOverviewRequest = { query: checked(z.strictObject(discoveryFields)) };
// failed-searches (also the admins' platform-wide one)
export const failedSearchesRequest = { query: checked(z.strictObject({ ...discoveryFields, sort: choice('sort', FAILED_SEARCH_SORTS, 'frequent'), ...searchFields, ...paging(10, 50) })) };
// product-views
export const productViewsRequest = { query: checked(z.strictObject({ ...discoveryFields, sort: choice('sort', PRODUCT_VIEW_SORTS, 'views'), ...viewFields, ...paging(10, 50) })) };
// wishlists
export const wishlistAnalyticsRequest = { query: checked(z.strictObject({ ...discoveryFields, sort: choice('sort', WISHLIST_SORTS, 'active'), ...filterFields, ...paging(10, 50) })) };
// product-discovery-export: one section as CSV, with that section's filters.
export const discoveryExportRequest = {
  query: checked(
    z.strictObject({
      ...discoveryFields,
      section: z.enum(DISCOVERY_SECTIONS, `section must be one of: ${DISCOVERY_SECTIONS.join(', ')}`),
      sort: optionalInUrl(z.enum([...new Set([...FAILED_SEARCH_SORTS, ...PRODUCT_VIEW_SORTS, ...WISHLIST_SORTS])] as [string, ...string[]], 'sort is not one of the choices').optional()),
      ...viewFields,
      q: searchFilter,
    }),
  ),
};
