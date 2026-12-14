// Seller Center calls. Product add / edit / delete go to /api/products, where the server
// lets a seller touch only their own products, and only once their shop is approved.
import type {
  AnswerCancelRequest,
  ApiMessage,
  CancelSellerOrderRequest,
  InventoryTransactionListResponse,
  InventoryTransactionQuery,
  SaveProductResponse,
  SaveSellerOrderResponse,
  SellerOrderListResponse,
  SellerOrderNoteListResponse,
  SellerOrderNoteQuery,
  SellerOrderQuery,
  SellerOrderResponse,
  SellerOrderStatsResponse,
  SellerOverviewResponse,
  SellerProduct,
  SellerProductListResponse,
  SellerProductQuery,
  SellerProductRequest,
  SellerProductResponse,
  SellerInfoResponse,
  ShopPhoto,
  ShopStatsResponse,
  UpdateSellerOrderRequest,
  UpdateSellerProductRequest,
  UpdateShopRequest,
} from '@shopsphere/shared';
import { request, send } from './client.ts';
import { sendForm } from './upload.ts';

const query = (params: SellerProductQuery | SellerOrderQuery | SellerOrderNoteQuery | InventoryTransactionQuery) => {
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

  /** What customers wrote with their orders. */
  orderNotes: (params: SellerOrderNoteQuery = {}) => request<SellerOrderNoteListResponse>(`/seller/order-notes${query(params)}`),

  orderStats: () => request<SellerOrderStatsResponse>('/seller/orders/stats'),

  order: (id: string) => request<SellerOrderResponse>(`/seller/orders/${encodeURIComponent(id)}`),

  updateOrder: (id: string, data: UpdateSellerOrderRequest) =>
    send<SaveSellerOrderResponse>('PATCH', `/seller/orders/${encodeURIComponent(id)}/status`, data),

  cancelOrder: (id: string, data: CancelSellerOrderRequest) =>
    send<SaveSellerOrderResponse>('POST', `/seller/orders/${encodeURIComponent(id)}/cancel`, data),

  /** The customer asked to cancel what is already being prepared. */
  answerCancelRequest: (id: string, data: AnswerCancelRequest) =>
    send<SaveSellerOrderResponse>('POST', `/seller/orders/${encodeURIComponent(id)}/cancellation-request`, data),

  stockMovements: (params: InventoryTransactionQuery = {}) =>
    request<InventoryTransactionListResponse>(`/seller/inventory/transactions${query(params)}`),

  createProduct: (data: SellerProductRequest) => send<SaveProductResponse<SellerProduct>>('POST', '/products', data),

  updateProduct: (id: string, data: UpdateSellerProductRequest) =>
    send<SaveProductResponse<SellerProduct>>('PUT', `/products/${encodeURIComponent(id)}`, data),

  deleteProduct: (id: string) => send<ApiMessage>('DELETE', `/products/${encodeURIComponent(id)}`),
};
