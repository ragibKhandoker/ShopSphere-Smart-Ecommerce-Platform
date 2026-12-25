import type { ApiErrorCode, ProductImage } from '@shopsphere/shared';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { cloudinaryClient, isCloudinaryConfigured } from '../config/cloudinary.ts';
import { LOCAL_URL_PREFIX, uploadConfig, type UploadConfig } from '../config/uploadConfig.ts';
import Brand from '../models/Brand.ts';
import Category from '../models/Category.js';
import Order from '../models/Order.ts';
import Product from '../models/Product.js';
import { readImageInfo, type ImageInfo } from '../utils/imageInfo.ts';

// Product photo storage. Cloudinary first; when it fails (or isn't set up) and
// ENABLE_LOCAL_FALLBACK is on, the photo is saved on this server's disk instead, and the
// response says so. With IMAGE_STORAGE_PROVIDER=local photos always go to the disk.
//
// Photos are removed from storage only after the database no longer points to them, and
// never while another product or a past order still shows them.

/** A file as Multer hands it over (memory storage, or read back from a disk-storage temp file). */
export interface IncomingImage {
  buffer: Buffer;
  size: number;
  mimetype: string;
  originalname: string;
  /** The form field it was sent in. */
  field?: string;
}

/** A file that was checked to be a JPG / PNG / WEBP photo that opens, down to its last pixel. */
export interface CheckedImage extends IncomingImage {
  info: ImageInfo;
  /** A safe version of the file name, only for messages. */
  label: string;
}

/** A stored photo, as saved in the product. */
export type StoredImage = Omit<ProductImage, 'id' | 'isPrimary' | 'order'>;

/** A photo problem the admin can fix (or a storage outage): becomes a JSON error response. */
export class ImageError extends Error {
  status: number;
  code: ApiErrorCode;
  constructor(status: number, code: ApiErrorCode, message: string) {
    super(message);
    this.name = 'ImageError';
    this.status = status;
    this.code = code;
  }
}

/** Never trust the browser's file name: keep a short, harmless version for messages only. */
export const safeFileLabel = (name: unknown) =>
  (typeof name === 'string' ? name : '').normalize('NFC').replace(/[^\p{L}\p{N}._\- ()]/gu, '').trim().slice(-60) || 'image';

const MAX_SIDE = 10_000;
const MAX_PIXELS = 50_000_000;

const brokenImage = (label: string) =>
  new ImageError(400, 'BROKEN_IMAGE', `“${label}” is damaged or incomplete and can’t be opened. Please choose another photo.`);

const open = (buffer: Buffer) => sharp(buffer, { failOn: 'error', limitInputPixels: MAX_PIXELS, animated: false });

/** Reads the whole photo: a file that only starts like one (cut off, or something else behind the header) fails. */
const checkReadable = async ({ buffer, label }: CheckedImage) => {
  try {
    await open(buffer).resize(64, 64, { fit: 'inside' }).raw().toBuffer();
  } catch {
    throw brokenImage(label);
  }
};

/**
 * Checks the files' count, size, real type (from their bytes), duplicates, and that each one opens.
 * Throws an ImageError with a message the admin can act on.
 */
export const validateImageFiles = async (files: IncomingImage[], cfg: UploadConfig = uploadConfig()): Promise<CheckedImage[]> => {
  if (files.length > cfg.maxImages) {
    throw new ImageError(400, 'TOO_MANY_IMAGES', `You can upload at most ${cfg.maxImages} ${cfg.maxImages === 1 ? 'photo' : 'photos per product'}`);
  }
  const seen = new Set<string>();
  const checked = files.map((file) => {
    const label = safeFileLabel(file.originalname);
    if (!file.buffer?.length) throw new ImageError(400, 'EMPTY_IMAGE', `“${label}” is empty`);
    if (file.buffer.length > cfg.maxBytes) {
      throw new ImageError(413, 'IMAGE_TOO_LARGE', `“${label}” is larger than ${Math.round(cfg.maxBytes / 1024 / 102.4) / 10} MB`);
    }
    const info = readImageInfo(file.buffer);
    if (!info) throw new ImageError(415, 'UNSUPPORTED_IMAGE_TYPE', `“${label}” isn’t a JPG, PNG or WEBP image`);
    if (info.width > MAX_SIDE || info.height > MAX_SIDE || info.width * info.height > MAX_PIXELS) {
      throw new ImageError(400, 'IMAGE_DIMENSIONS', `“${label}” is too large (${info.width}×${info.height}). Use a photo up to ${MAX_SIDE}px wide.`);
    }
    const hash = crypto.createHash('sha256').update(file.buffer).digest('hex');
    if (seen.has(hash)) throw new ImageError(400, 'DUPLICATE_IMAGE', `“${label}” was selected twice`);
    seen.add(hash);
    return { ...file, size: file.buffer.length, info, label };
  });
  // One at a time: a big photo takes a lot of memory while it is open.
  for (const image of checked) await checkReadable(image);
  return checked;
};

// ---------- Uploading ----------

/** Cloudinary's answers about the photo itself. Anything else is a problem with Cloudinary, not with the photo. */
const REFUSED_PHOTO = /invalid image file|image file format|unsupported image/i;

const PHOTO_SIDE = 1600;

/** Uploads one photo to Cloudinary: shrunk to at most 1600px, converted to WEBP, compressed. */
const uploadToCloudinary = (image: CheckedImage, cfg: UploadConfig) =>
  new Promise<StoredImage>((resolve, reject) => {
    const client = cloudinaryClient();
    if (!client) return reject(new Error('Cloudinary is not configured'));
    const stream = client.uploader.upload_stream(
      {
        folder: cfg.cloudinaryFolder,
        resource_type: 'image',
        type: 'upload',
        unique_filename: true,
        use_filename: false,
        overwrite: false,
        allowed_formats: ['jpg', 'jpeg', 'png', 'webp'],
        format: 'webp',
        transformation: [{ width: PHOTO_SIDE, height: PHOTO_SIDE, crop: 'limit', quality: 'auto:good' }],
        timeout: 60_000,
      },
      (error, result) => {
        if (error?.message && REFUSED_PHOTO.test(error.message)) return reject(brokenImage(image.label));
        if (error || !result?.secure_url) return reject(new Error(error?.message || 'Cloudinary returned no result'));
        resolve({
          public_id: result.public_id,
          secure_url: result.secure_url,
          provider: 'cloudinary',
          width: result.width,
          height: result.height,
          format: result.format,
          bytes: result.bytes,
        });
      },
    );
    stream.end(image.buffer);
  });

/**
 * Saves one photo in LOCAL_UPLOAD_DIR under a new random name (never the browser's name). Like Cloudinary does, it
 * is turned upright, shrunk to at most 1600px and made into a new WEBP: where and with what it was taken (EXIF, GPS)
 * isn't copied, nor is anything else hidden in the file.
 */
export const saveLocalImage = async (image: CheckedImage, cfg: UploadConfig = uploadConfig()): Promise<StoredImage> => {
  await fs.mkdir(cfg.localDir, { recursive: true });
  const { data, info } = await open(image.buffer)
    .rotate()
    .resize(PHOTO_SIDE, PHOTO_SIDE, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });
  const name = `${crypto.randomUUID()}.webp`;
  // "wx": fail rather than overwrite, should a name ever repeat.
  await fs.writeFile(path.join(cfg.localDir, name), data, { flag: 'wx' });
  return {
    public_id: name,
    secure_url: `${LOCAL_URL_PREFIX}/${name}`,
    provider: 'local',
    width: info.width,
    height: info.height,
    format: 'webp',
    bytes: data.length,
  };
};

const brief = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 160);

export interface UploadOutcome {
  image: StoredImage;
  /** Why the photo went to the local disk instead of Cloudinary (absent when it didn't). */
  fallbackReason?: 'cloudinary_failed' | 'cloudinary_not_configured';
}

/** Stores one photo with the configured provider, falling back to the local disk if allowed. */
export const uploadImage = async (image: CheckedImage, cfg: UploadConfig = uploadConfig()): Promise<UploadOutcome> => {
  if (cfg.provider === 'local') {
    try {
      return { image: await saveLocalImage(image, cfg) };
    } catch (err) {
      console.error(`[images] Saving a photo on the local disk failed: ${brief(err)}`);
      throw new ImageError(503, 'STORAGE_UNAVAILABLE', 'Couldn’t save the photos on the server. Please try again later.');
    }
  }

  let fallbackReason: UploadOutcome['fallbackReason'] = 'cloudinary_not_configured';
  if (isCloudinaryConfigured()) {
    try {
      return { image: await uploadToCloudinary(image, cfg) };
    } catch (err) {
      // The photo is the problem: saving it somewhere else wouldn't make it open.
      if (err instanceof ImageError) throw err;
      fallbackReason = 'cloudinary_failed';
      if (!cfg.localFallback) {
        console.error(`[images] Cloudinary upload failed: ${brief(err)}`);
        throw new ImageError(502, 'IMAGE_UPLOAD_FAILED', 'Couldn’t upload the photos to Cloudinary. Please try again in a moment.');
      }
      console.warn(`[images] Cloudinary upload failed (${brief(err)}); saving the photo on the local disk instead`);
    }
  } else if (!cfg.localFallback) {
    throw new ImageError(
      503,
      'STORAGE_NOT_CONFIGURED',
      'Photo uploads aren’t set up on the server: Cloudinary isn’t configured and the local fallback is off.',
    );
  }

  try {
    return { image: await saveLocalImage(image, cfg), fallbackReason };
  } catch (err) {
    console.error(`[images] Local fallback failed too: ${brief(err)}`);
    throw new ImageError(
      503,
      'STORAGE_UNAVAILABLE',
      fallbackReason === 'cloudinary_failed'
        ? 'Image storage is unavailable: Cloudinary and the server’s disk both failed. Nothing was saved; please try again later.'
        : 'Couldn’t save the photos on the server. Nothing was saved; please try again later.',
    );
  }
};

/**
 * Stores every photo, keeping their order. If any one fails, the ones already stored are
 * removed again and the whole upload fails: a product never ends up with half its photos.
 */
export const uploadMultipleImages = async (images: CheckedImage[], cfg: UploadConfig = uploadConfig()) => {
  if (!images.length) return { images: [] as StoredImage[], fallback: 0 };
  // Two at a time: quick, without opening many connections to Cloudinary at once.
  const results: PromiseSettledResult<UploadOutcome>[] = [];
  for (let i = 0; i < images.length; i += 2) {
    results.push(...(await Promise.allSettled(images.slice(i, i + 2).map((img) => uploadImage(img, cfg)))));
  }
  const stored = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) {
    await cleanupUploadedImages(stored.map((s) => s.image), { checkReferences: false });
    if (failed.reason instanceof ImageError) {
      if (stored.length) failed.reason.message = `${failed.reason.message} (${stored.length} of ${images.length} photos had uploaded; they were removed.)`;
      throw failed.reason;
    }
    throw failed.reason;
  }
  return { images: stored.map((s) => s.image), fallback: stored.filter((s) => s.fallbackReason).length };
};

// ---------- Deleting ----------

const LOCAL_NAME_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

/** The file a local photo id points to, or null for anything but a name this app generated. */
export const localImagePath = (name: string, cfg: UploadConfig = uploadConfig()) => {
  if (!LOCAL_NAME_RE.test(name)) return null;
  const full = path.resolve(cfg.localDir, name);
  // Belt and braces against path traversal: the file must sit directly in the upload folder.
  return path.dirname(full) === cfg.localDir ? full : null;
};

export const deleteCloudinaryImage = async (publicId: string) => {
  const client = cloudinaryClient();
  if (!client) throw new Error('Cloudinary is not configured');
  const { result } = await client.uploader.destroy(publicId, { resource_type: 'image', invalidate: true });
  // "not found": already gone, which is what we wanted.
  if (result !== 'ok' && result !== 'not found') throw new Error(`Cloudinary answered “${result}”`);
};

export const deleteLocalImage = async (name: string, cfg: UploadConfig = uploadConfig()) => {
  const file = localImagePath(name, cfg);
  if (!file) throw new Error('Not a local photo name this app created');
  await fs.rm(file, { force: true });
};

/** Is this photo still shown by another product, category or brand, or by a past order (orders keep the photo URL)? */
const stillInUse = async (image: StoredImage, productId?: unknown) => {
  const { provider, public_id } = image;
  const [product, category, brand, order] = await Promise.all([
    Product.exists({
      ...(productId ? { _id: { $ne: productId } } : {}),
      images: { $elemMatch: { provider, public_id } },
    }),
    Category.exists({ 'imageFile.provider': provider, 'imageFile.public_id': public_id } as object),
    Brand.exists({
      $or: [
        { 'logo.provider': provider, 'logo.public_id': public_id },
        { 'banner.provider': provider, 'banner.public_id': public_id },
      ],
    }),
    Order.exists({ 'items.image': image.secure_url }),
  ]);
  return Boolean(product || category || brand || order);
};

/**
 * Removes photos from their storage provider. Photos from other sites ("external") are
 * never touched. Failures are logged and reported, never thrown: the product's data is
 * already saved, and a leftover file is harmless.
 *
 * `checkReferences` (default true): keep photos another product or an order still shows.
 * Turned off only for photos this request uploaded a moment ago and never saved.
 */
export const cleanupUploadedImages = async (
  images: StoredImage[],
  { productId, checkReferences = true }: { productId?: unknown; checkReferences?: boolean } = {},
) => {
  const report = { deleted: 0, kept: 0, failed: 0 };
  const cfg = uploadConfig();
  for (const image of images) {
    if (image.provider !== 'cloudinary' && image.provider !== 'local') continue;
    try {
      if (checkReferences && (await stillInUse(image, productId))) {
        report.kept += 1;
        continue;
      }
      if (image.provider === 'cloudinary') await deleteCloudinaryImage(image.public_id);
      else await deleteLocalImage(image.public_id, cfg);
      report.deleted += 1;
    } catch (err) {
      report.failed += 1;
      console.warn(`[images] Couldn’t delete ${image.provider} photo ${image.public_id}: ${brief(err)}`);
    }
  }
  return report;
};
