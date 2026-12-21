// The homepage's product shelves (docs/HOMEPAGE_SHELVES.md). For You is worked out from the signed-in
// account's token, never from anything the page sends.
import type { ApiOk, HomepageShelvesResponse, ProductEventRequest, ProductEventType, ProductViewSource, ShelfPageQuery, ShelfPageResponse, ShelfSlug } from '@shopsphere/shared';
import { hasConsent } from '../utils/consent.ts';
import { request, send, toQuery } from './client.ts';

export const homepageApi = {
  shelves: (limit?: number) => request<HomepageShelvesResponse>(`/homepage/shelves${toQuery({ limit })}`),
  shelf: (slug: ShelfSlug, query: ShelfPageQuery) => request<ShelfPageResponse>(`/homepage/${slug}${toQuery(query)}`),
  /**
   * Counts a product view or add-to-cart for Trending, For You and seller analytics (views: with the kind of page it
   * was opened from). Only a statistic, so only with analytics consent (docs/COOKIE_CONSENT.md), and a failure is
   * nobody's business.
   */
  track: (productId: string, type: ProductEventType, source?: ProductViewSource) => {
    if (!hasConsent('analytics')) return;
    send<ApiOk>('POST', '/homepage/events', { productId, type, ...(source && { source }) } satisfies ProductEventRequest).catch(() => {});
  },
};
