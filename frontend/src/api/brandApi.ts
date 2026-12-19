// Brand pages (public) and brand management (admins; the server checks the role on every call).
import type {
  AdminBrandListResponse,
  AdminBrandQuery,
  AdminBrandResponse,
  BrandDetailsResponse,
  BrandPageResponse,
  BrandProductsResponse,
  BrandQuery,
  BrandSearchResponse,
  CreateBrandRequest,
  DeleteBrandQuery,
  DeleteBrandResponse,
  ProductQuery,
  SaveBrandResponse,
  UpdateBrandRequest,
  UpdateBrandStatusRequest,
} from '@shopsphere/shared';
import type { BrandPhotos } from '../types/brand.ts';
import { request, send, toQuery } from './client.ts';
import { sendForm } from './upload.ts';

const enc = encodeURIComponent;

/** The fields as JSON in "data", and the new pictures in "logo" and "banner". */
const brandForm = (payload: UpdateBrandRequest, photos: BrandPhotos) => {
  const form = new FormData();
  form.append('data', JSON.stringify(payload));
  for (const name of ['logo', 'banner'] as const) {
    const file = photos[name];
    if (file) form.append(name, file, file.name);
  }
  return form;
};

export const brandApi = {
  list: (query: BrandQuery) => request<BrandPageResponse>(`/brands${toQuery(query)}`),
  /** Active brands to choose from. */
  search: (q: string) => request<BrandSearchResponse>(`/brands/search${toQuery({ q })}`),
  bySlug: (slug: string) => request<BrandDetailsResponse>(`/brands/${enc(slug)}`),
  products: (slug: string, query: ProductQuery) => request<BrandProductsResponse>(`/brands/${enc(slug)}/products${toQuery(query)}`),

  // ---------- Admin ----------
  adminList: (query: AdminBrandQuery) => request<AdminBrandListResponse>(`/admin/brands${toQuery(query)}`),
  adminGet: (id: string) => request<AdminBrandResponse>(`/admin/brands/${enc(id)}`),
  create: (payload: CreateBrandRequest, photos: BrandPhotos) => sendForm<SaveBrandResponse>('POST', '/brands', brandForm(payload, photos)),
  update: (id: string, payload: UpdateBrandRequest, photos: BrandPhotos) =>
    sendForm<SaveBrandResponse>('PUT', `/brands/${enc(id)}`, brandForm(payload, photos)),
  setStatus: (id: string, isActive: boolean) =>
    send<SaveBrandResponse>('PATCH', `/brands/${enc(id)}/status`, { isActive } satisfies UpdateBrandStatusRequest),
  /** `products`: what happens to the brand's products; needed when it has any. */
  remove: (id: string, products: DeleteBrandQuery = {}) => send<DeleteBrandResponse>('DELETE', `/brands/${enc(id)}${toQuery(products)}`),
};

/** What the brand field of the product forms searches: sellers see active brands, admins all of them. */
export const searchActiveBrands = async (text: string) => (await brandApi.search(text)).brands;
export const searchAllBrands = async (text: string) => (await brandApi.adminList({ search: text, limit: 20 })).brands;
