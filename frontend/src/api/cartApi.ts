// The signed-in account's cart (docs/CUSTOMER_ALERTS.md). The server knows whose it is from the access token.
import type { CartResponse, SaveCartRequest, SaveCartResponse } from '@shopsphere/shared';
import { request, send } from './client.ts';

export const cartApi = {
  get: () => request<CartResponse>('/cart'),
  /** The whole cart as it is now. */
  save: (items: SaveCartRequest['items']) => send<SaveCartResponse>('PUT', '/cart', { items } satisfies SaveCartRequest),
};
