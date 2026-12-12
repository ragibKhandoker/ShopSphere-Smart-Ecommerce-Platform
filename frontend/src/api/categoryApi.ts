// Category pages (public) and category management (admins; the server checks the role on every call).
import type {
  AdminCategory,
  CategoryDetails,
  CategoryNode,
  CategoryPayload,
  CategoryProductQuery,
  CategoryProducts,
  SaveCategoryResult,
} from '../types/category.ts';
import { request } from './client.js';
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
const categoryForm = (payload: CategoryPayload, picture: File | null) => {
  const form = new FormData();
  form.append('data', JSON.stringify(payload));
  if (picture) form.append('images', picture, picture.name);
  return form;
};

export const categoryApi = {
  tree: (): Promise<{ categories: CategoryNode[] }> => request('/categories/tree'),
  bySlug: (slug: string): Promise<CategoryDetails> => request(`/categories/slug/${enc(slug)}`),
  products: (slug: string, query: CategoryProductQuery): Promise<CategoryProducts> =>
    request(`/categories/slug/${enc(slug)}/products${productQuery(query)}`),

  // ---------- Admin ----------
  adminList: (): Promise<{ categories: AdminCategory[]; maxLevels: number }> => request('/admin/categories'),
  create: (payload: CategoryPayload, picture: File | null) =>
    sendForm<SaveCategoryResult>('POST', '/categories', categoryForm(payload, picture)),
  update: (id: string, payload: CategoryPayload, picture: File | null) =>
    sendForm<SaveCategoryResult>('PUT', `/categories/${enc(id)}`, categoryForm(payload, picture)),
  setStatus: (id: string, isActive: boolean): Promise<SaveCategoryResult> =>
    request(`/categories/${enc(id)}/status`, { method: 'PATCH', body: JSON.stringify({ isActive }) }),
  /** `moveProductsTo`: the category that takes over its products. */
  remove: (id: string, moveProductsTo?: string): Promise<{ message: string }> =>
    request(`/categories/${enc(id)}${moveProductsTo ? `?moveProductsTo=${enc(moveProductsTo)}` : ''}`, { method: 'DELETE' }),
};
