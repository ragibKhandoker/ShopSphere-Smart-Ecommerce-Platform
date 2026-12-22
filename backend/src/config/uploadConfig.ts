import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API_BASE } from './apiVersion.ts';

// Product photo uploads: where they are stored and the limits that apply.
// Read from the environment on every call, so tests (and a restart) pick up changes.

/** The backend folder: a relative LOCAL_UPLOAD_DIR is resolved from here, not from the shell's cwd. */
const BACKEND_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/**
 * The URL path local photos are served from (through the /api proxy, like every other API URL). Saved in the
 * products themselves, so it is permanent and has no version: routes/assetRoutes.ts serves it whatever the version.
 */
export const LOCAL_URL_PREFIX = `${API_BASE}/uploads/products`;

export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ImageMimeType = (typeof IMAGE_MIME_TYPES)[number];
export const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'] as const;

export type StorageProvider = 'cloudinary' | 'local';

const positive = (value: string | undefined, fallback: number, max: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
};

export const uploadConfig = () => {
  const env = process.env;
  const provider: StorageProvider = env.IMAGE_STORAGE_PROVIDER?.trim().toLowerCase() === 'local' ? 'local' : 'cloudinary';
  return {
    /** Where photos go first. */
    provider,
    /** With provider=cloudinary: save on this server's disk when Cloudinary fails or isn't set up. */
    localFallback: env.ENABLE_LOCAL_FALLBACK?.trim().toLowerCase() !== 'false',
    /** Folder for local photos. In production it must be on a persistent disk. */
    localDir: path.resolve(BACKEND_ROOT, env.LOCAL_UPLOAD_DIR?.trim() || 'uploads/products'),
    maxImages: Math.floor(positive(env.MAX_PRODUCT_IMAGES, 5, 20)),
    maxBytes: Math.round(positive(env.MAX_IMAGE_SIZE_MB, 5, 20) * 1024 * 1024),
    cloudinaryFolder: env.CLOUDINARY_FOLDER?.trim() || 'products',
  };
};

export type UploadConfig = ReturnType<typeof uploadConfig>;
