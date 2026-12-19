import mongoose from 'mongoose';

// A brand products can belong to (docs/BRANDS.md). Products point to it with `brandId` and keep its name
// in `brand`, which the shop's search, filters and cards read.

export const MAX_BRAND_NAME = 40;
export const MAX_BRAND_DESCRIPTION = 1000;

export interface BrandPicture {
  secure_url: string;
  public_id: string;
  provider: 'cloudinary' | 'local' | 'external';
}

export interface BrandFields {
  name: string;
  nameKey: string;
  slug: string;
  description: string;
  logo?: BrandPicture | null;
  banner?: BrandPicture | null;
  website: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const pictureSchema = new mongoose.Schema<BrandPicture>(
  {
    secure_url: { type: String, required: true },
    // Set when it was uploaded here (not a link), so it can be deleted from storage.
    public_id: { type: String, default: '' },
    provider: { type: String, enum: ['cloudinary', 'local', 'external'], required: true },
  },
  { _id: false },
);

const brandSchema = new mongoose.Schema<BrandFields>(
  {
    name: { type: String, required: true, trim: true, maxlength: MAX_BRAND_NAME },
    // The name in lower case: "Samsung" and "SAMSUNG" can't both exist. Lists are ordered by it.
    nameKey: { type: String, required: true, unique: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 80 },
    description: { type: String, trim: true, maxlength: MAX_BRAND_DESCRIPTION, default: '' },
    logo: { type: pictureSchema, default: null },
    banner: { type: pictureSchema, default: null },
    website: { type: String, trim: true, default: '' },
    // Off: its page and its place in the brand lists are gone. Its products stay in the shop.
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

brandSchema.index({ isActive: 1, nameKey: 1 });

/** Two names with the same key are the same brand. */
export const brandKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

export default mongoose.model<BrandFields>('Brand', brandSchema);
