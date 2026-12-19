// Brands: from the API contract (shared/src/brand.ts), under the names this app uses.
export type {
  AdminBrand,
  Brand,
  BrandOption,
  BrandStatusFilter,
  CreateBrandRequest as BrandPayload,
  DeleteBrandQuery,
} from '@shopsphere/shared';

/** New files for a brand's pictures. */
export interface BrandPhotos {
  logo: File | null;
  banner: File | null;
}
