// Order calls (/api/orders). All protected: `request` sends the stored JWT.
import type { Order, OrderPage, OrderStatus, PlaceOrderInput, Shipment } from '../types/order.ts';
import { request } from './client.js';

const query = (params: Record<string, string | number | undefined>) => {
  const q = new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  return q ? `?${q}` : '';
};

export const ordersApi = {
  place: (data: PlaceOrderInput): Promise<{ order: Order; message: string }> =>
    request('/orders', { method: 'POST', body: JSON.stringify(data) }),

  /** The signed-in customer's orders, newest first. */
  mine: (page = 1, limit = 10): Promise<OrderPage> => request(`/orders/my-orders${query({ page, limit })}`),

  get: (id: string): Promise<{ order: Order }> => request(`/orders/${encodeURIComponent(id)}`),

  // ---------- Admin ----------
  all: (params: { status?: OrderStatus; page?: number; limit?: number } = {}): Promise<
    OrderPage & { counts: Partial<Record<OrderStatus, number>> }
  > => request(`/orders${query(params)}`),

  setStatus: (id: string, status: OrderStatus, shipment?: Shipment): Promise<{ order: Order; message: string }> =>
    request(`/orders/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: JSON.stringify({ status, shipment }) }),
};
