// Category pages (public) and category management (admins; the server checks the role on every call).
import type {
  AdminCategoryListResponse,
  CategoryDetailsResponse,
  CategoryProductQuery,
  CategoryProductsResponse,
  CategoryTreeResponse,
  CreateCategoryRequest,
  DeleteCategoryResponse,
  SaveCategoryResponse,
  UpdateCategoryRequest,
  UpdateCategoryStatusRequest,
} from '@shopsphere/shared';
import { request, send } from './client.ts';
import { sendForm } from './upload.ts';

const enc = encodeURIComponent;

const productQuery = ({ brand = [], ...rest }: CategoryProductQuery) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(rest)) if (v !== undefined && v !== '' && v !== false) q.set(k, String(v));
  for (const b of brand) q.append('brand', b);
  const text = q.toString();
  return text ? `?${text}` : '';
};

/** The fields as JSON in "data", and the new picture (if any) in "images". */
const categoryForm = (payload: UpdateCategoryRequest, picture: File | null) => {
  const form = new FormData();
  form.append('data', JSON.stringify(payload));
  if (picture) form.append('images', picture, picture.name);
  return form;
};

export const categoryApi = {
  tree: () => request<CategoryTreeResponse>('/categories/tree'),
  bySlug: (slug: string) => request<CategoryDetailsResponse>(`/categories/slug/${enc(slug)}`),
  products: (slug: string, query: CategoryProductQuery) =>
    request<CategoryProductsResponse>(`/categories/slug/${enc(slug)}/products${productQuery(query)}`),

  // ---------- Admin ----------
  adminList: () => request<AdminCategoryListResponse>('/admin/categories'),
  create: (payload: CreateCategoryRequest, picture: File | null) =>
    sendForm<SaveCategoryResponse>('POST', '/categories', categoryForm(payload, picture)),
  update: (id: string, payload: UpdateCategoryRequest, picture: File | null) =>
    sendForm<SaveCategoryResponse>('PUT', `/categories/${enc(id)}`, categoryForm(payload, picture)),
  setStatus: (id: string, isActive: boolean) =>
    send<SaveCategoryResponse>('PATCH', `/categories/${enc(id)}/status`, { isActive } satisfies UpdateCategoryStatusRequest),
  /** `moveProductsTo`: the category that takes over its products. */
  remove: (id: string, moveProductsTo?: string) =>
    send<DeleteCategoryResponse>('DELETE', `/categories/${enc(id)}${moveProductsTo ? `?moveProductsTo=${enc(moveProductsTo)}` : ''}`),
};
