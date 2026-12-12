// The signed-in user's wishlist. The server knows whose it is from the access token.
import type { WishlistPageData, WishlistQuery } from '../types/wishlist.ts';
import { request } from './client.js';

const send = (method: string, path: string, body?: unknown) => request(`/wishlist${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });

export const wishlistApi = {
  list: (query: WishlistQuery): Promise<WishlistPageData> =>
    request(`/wishlist?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}`),
  /** Every saved id, newest first: one call tells all the hearts on the site whether they're filled. */
  ids: (): Promise<{ productIds: string[]; count: number }> => request('/wishlist/ids'),
  add: (productId: string): Promise<{ added: boolean; count: number }> => send('POST', '/add', { productId }),
  remove: (productId: string): Promise<{ removed: boolean; count: number }> => send('DELETE', `/remove/${encodeURIComponent(productId)}`),
  merge: (productIds: string[]): Promise<{ added: number; productIds: string[]; count: number }> => send('POST', '/merge', { productIds }),
  clear: (): Promise<{ count: number }> => send('DELETE', '/clear'),
};
