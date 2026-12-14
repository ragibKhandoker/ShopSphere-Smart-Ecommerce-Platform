// Seller Center calls. Product add / edit / delete go to /api/products, where the server
// lets a seller touch only their own products, and only once their shop is approved.
import type {
  ApiMessage,
  SaveProductResponse,
  SellerOrderListResponse,
  SellerOrderQuery,
  SellerOverviewResponse,
  SellerProduct,
  SellerProductListResponse,
  SellerProductQuery,
  SellerProductRequest,
  SellerProductResponse,
  SellerInfoResponse,
  ShopPhoto,
  ShopStatsResponse,
  UpdateSellerProductRequest,
  UpdateShopRequest,
} from '@shopsphere/shared';
import { request, send } from './client.ts';
import { sendForm } from './upload.ts';

const query = (params: SellerProductQuery | SellerOrderQuery) => {
  const q = new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== '' && v !== 'all')
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  return q ? `?${q}` : '';
};

export const sellerApi = {
  overview: () => request<SellerOverviewResponse>('/seller/overview'),

  updateShop: (data: UpdateShopRequest) => send<SellerInfoResponse>('PUT', '/seller/shop', data),

  shopStats: () => request<ShopStatsResponse>('/seller/shop/stats'),

  saveShopPhoto: (photo: ShopPhoto, image: Blob) => {
    const form = new FormData();
    form.append('images', image, `${photo}.${image.type.split('/')[1]}`);
    return sendForm<SellerInfoResponse>('PUT', `/seller/shop/photos/${photo}`, form);
  },

  removeShopPhoto: (photo: ShopPhoto) => send<SellerInfoResponse>('DELETE', `/seller/shop/photos/${photo}`),

  products: (params: SellerProductQuery = {}) => request<SellerProductListResponse>(`/seller/products${query(params)}`),

  product: (id: string) => request<SellerProductResponse>(`/seller/products/${encodeURIComponent(id)}`),

  orders: (params: SellerOrderQuery = {}) => request<SellerOrderListResponse>(`/seller/orders${query(params)}`),

  createProduct: (data: SellerProductRequest) => send<SaveProductResponse<SellerProduct>>('POST', '/products', data),

  updateProduct: (id: string, data: UpdateSellerProductRequest) =>
    send<SaveProductResponse<SellerProduct>>('PUT', `/products/${encodeURIComponent(id)}`, data),

  deleteProduct: (id: string) => send<ApiMessage>('DELETE', `/products/${encodeURIComponent(id)}`),
};
