// Admin product management. Lists and details come from /api/admin/products (every product,
// drafts too, with the cost price); saving goes to /api/products, as multipart/form-data
// so photos can be uploaded with progress. The server checks the admin role on every call.
import type {
  AdminProduct,
  AdminProductCounts,
  AdminProductPayload,
  AdminProductQuery,
  SaveProductResult,
} from '../types/adminProduct.ts';
import type { Paged } from '../types/seller.ts';
import type { UploadLimits } from '../utils/productImages.ts';
import { request } from './client.js';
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
const productForm = (payload: AdminProductPayload, files: File[]) => {
  const form = new FormData();
  form.append('data', JSON.stringify(payload));
  for (const file of files) form.append('images', file, file.name);
  return form;
};

export const productAdminApi = {
  list: (params: AdminProductQuery = {}): Promise<Paged & { products: AdminProduct[]; counts: AdminProductCounts }> =>
    request(`/admin/products${query(params)}`),

  get: (id: string): Promise<{ product: AdminProduct }> => request(`/admin/products/${encodeURIComponent(id)}`),

  /** Photo limits (count, size, where they are stored) as configured on the server. */
  settings: (): Promise<{ images: UploadLimits & { types: string[] } }> => request('/admin/product-settings'),

  create: (payload: AdminProductPayload, files: File[], onProgress?: (p: UploadProgress) => void) =>
    sendForm<SaveProductResult>('POST', '/products', productForm(payload, files), onProgress),

  update: (id: string, payload: AdminProductPayload, files: File[], onProgress?: (p: UploadProgress) => void) =>
    sendForm<SaveProductResult>('PUT', `/products/${encodeURIComponent(id)}`, productForm(payload, files), onProgress),

  remove: (id: string): Promise<{ message: string }> => request(`/products/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
