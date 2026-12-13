// The signed-in user's wishlist. The server knows whose it is from the access token.
import type {
  AddToWishlistRequest,
  AddToWishlistResponse,
  ClearWishlistResponse,
  MergeWishlistRequest,
  MergeWishlistResponse,
  RemoveFromWishlistResponse,
  WishlistIdsResponse,
  WishlistQuery,
  WishlistResponse,
} from '@shopsphere/shared';
import { request, send } from './client.ts';

export const wishlistApi = {
  list: (query: WishlistQuery) =>
    request<WishlistResponse>(`/wishlist?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}`),
  /** Every saved id, newest first: one call tells all the hearts on the site whether they're filled. */
  ids: () => request<WishlistIdsResponse>('/wishlist/ids'),
  add: (productId: string) =>
    send<AddToWishlistResponse>('POST', '/wishlist/add', { productId } satisfies AddToWishlistRequest),
  remove: (productId: string) =>
    send<RemoveFromWishlistResponse>('DELETE', `/wishlist/remove/${encodeURIComponent(productId)}`),
  merge: (productIds: string[]) =>
    send<MergeWishlistResponse>('POST', '/wishlist/merge', { productIds } satisfies MergeWishlistRequest),
  clear: () => send<ClearWishlistResponse>('DELETE', '/wishlist/clear'),
};
