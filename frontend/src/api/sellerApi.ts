// Seller Center calls. Product add / edit / delete go to /api/products, where the server
// lets a seller touch only their own products, and only once their shop is approved.
import type { SellerInfo } from '../types/account.ts';
import type { OrderStatus } from '../types/order.ts';
import type {
  Paged,
  ProductInput,
  SellerOrder,
  SellerOverview,
  SellerProduct,
  ShopInput,
  StockFilter,
} from '../types/seller.ts';
import { request } from './client.js';

const query = (params: Record<string, string | number | undefined>) => {
  const q = new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== '' && v !== 'all')
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  return q ? `?${q}` : '';
};

export const sellerApi = {
  overview: (): Promise<SellerOverview> => request('/seller/overview'),

  updateShop: (data: ShopInput): Promise<{ seller: SellerInfo; message: string }> =>
    request('/seller/shop', { method: 'PUT', body: JSON.stringify(data) }),

  products: (params: { search?: string; stock?: StockFilter; page?: number; limit?: number } = {}): Promise<
    Paged & { products: SellerProduct[] }
  > => request(`/seller/products${query(params)}`),

  product: (id: string): Promise<{ product: SellerProduct }> => request(`/seller/products/${encodeURIComponent(id)}`),

  orders: (params: { status?: OrderStatus | 'all'; page?: number; limit?: number } = {}): Promise<
    Paged & { orders: SellerOrder[]; counts: Partial<Record<OrderStatus, number>> }
  > => request(`/seller/orders${query(params)}`),

  createProduct: (data: ProductInput): Promise<{ product: SellerProduct; message: string }> =>
    request('/products', { method: 'POST', body: JSON.stringify(data) }),

  updateProduct: (id: string, data: Partial<ProductInput>): Promise<{ product: SellerProduct; message: string }> =>
    request(`/products/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(data) }),

  deleteProduct: (id: string): Promise<{ message: string }> =>
    request(`/products/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
