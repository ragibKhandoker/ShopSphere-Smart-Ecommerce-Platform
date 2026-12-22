// Admin product management. Lists and details come from /api/v1/admin/products (every product,
// drafts too, with the cost price); saving goes to /api/v1/products, as multipart/form-data
// so photos can be uploaded with progress. The server checks the admin role on every call.
import type {
  AdminProductListResponse,
  AdminProductQuery,
  AdminProductResponse,
  ApiMessage,
  CreateProductRequest,
  ProductSettingsResponse,
  SaveProductResponse,
  UpdateProductRequest,
} from '@shopsphere/shared';
import { request, send } from './client.ts';
import { sendForm, type UploadProgress } from './upload.ts';

const query = (params: AdminProductQuery) => {
  const q = new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== '' && v !== 'all')
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  return q ? `?${q}` : '';
};

/** The request body: product fields as JSON in "data", new photos in "images" (in the order of the layout's file numbers). */
const productForm = (payload: UpdateProductRequest, files: File[]) => {
  const form = new FormData();
  form.append('data', JSON.stringify(payload));
  for (const file of files) form.append('images', file, file.name);
  return form;
};

export const productAdminApi = {
  list: (params: AdminProductQuery = {}) =>
    request<AdminProductListResponse>(`/admin/products${query(params)}`),

  get: (id: string) => request<AdminProductResponse>(`/admin/products/${encodeURIComponent(id)}`),

  /** Photo limits (count, size, where they are stored) as configured on the server. */
  settings: () => request<ProductSettingsResponse>('/admin/product-settings'),

  create: (payload: CreateProductRequest, files: File[], onProgress?: (p: UploadProgress) => void) =>
    sendForm<SaveProductResponse>('POST', '/products', productForm(payload, files), onProgress),

  update: (id: string, payload: UpdateProductRequest, files: File[], onProgress?: (p: UploadProgress) => void) =>
    sendForm<SaveProductResponse>('PUT', `/products/${encodeURIComponent(id)}`, productForm(payload, files), onProgress),

  remove: (id: string) => send<ApiMessage>('DELETE', `/products/${encodeURIComponent(id)}`),
};
