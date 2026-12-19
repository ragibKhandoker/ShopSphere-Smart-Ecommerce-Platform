// "Notify me when available" (docs/STOCK_NOTIFICATIONS.md). Subscribing works for guests too.
import type {
  CancelStockNotificationResponse,
  MyStockNotificationsQuery,
  MyStockNotificationsResponse,
  SubscribeStockRequest,
  SubscribeStockResponse,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

export const stockNotificationApi = {
  /** Signed in, the server uses the account's address and ignores `email`. */
  subscribe: (productId: string, email: string) =>
    send<SubscribeStockResponse>('POST', '/stock-notifications/subscribe', { productId, email } satisfies SubscribeStockRequest),
  mine: (query: MyStockNotificationsQuery = {}) => request<MyStockNotificationsResponse>(`/stock-notifications/my-subscriptions${toQuery(query)}`),
  cancel: (id: string) => send<CancelStockNotificationResponse>('DELETE', `/stock-notifications/${encodeURIComponent(id)}`),
};
