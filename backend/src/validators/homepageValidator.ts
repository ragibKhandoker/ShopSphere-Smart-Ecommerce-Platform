import type { HomepageShelvesQuery, ProductEventRequest, ShelfPageQuery, ShelfSlug } from '@shopsphere/shared';
import * as z from 'zod';
import { INTERACTION_TYPES } from '../models/ProductInteraction.ts';
import { VIEW_SOURCES } from '../models/ProductView.ts';
import { objectId, paging } from './commonValidator.ts';

// The homepage's product shelves (/api/v1/homepage, docs/HOMEPAGE_SHELVES.md).

export const SHELF_SLUGS = ['flash-deals', 'new-arrivals', 'trending', 'best-sellers', 'under-500', 'for-you'] as const satisfies readonly ShelfSlug[];

// GET /api/v1/homepage/shelves?limit=
export const shelvesRequest = {
  query: z.object({ limit: paging(12, 20).limit }) satisfies z.ZodType<HomepageShelvesQuery>,
};

// GET /api/v1/homepage/:shelf?page=&limit=
export const shelfPageRequest = {
  params: z.object({ shelf: z.enum(SHELF_SLUGS, 'Unknown shelf') }),
  query: z.object(paging(24, 48)) satisfies z.ZodType<ShelfPageQuery>,
};

// POST /api/v1/homepage/events
export const productEventRequest = {
  body: z.strictObject({
    productId: objectId('Invalid product id'),
    type: z.enum(INTERACTION_TYPES, 'type must be view or cart'),
    // Views: the page the product was opened from (docs/PRODUCT_DISCOVERY_ANALYTICS.md).
    source: z.enum(VIEW_SOURCES, `source must be one of: ${VIEW_SOURCES.join(', ')}`).optional(),
  }) satisfies z.ZodType<ProductEventRequest>,
};
