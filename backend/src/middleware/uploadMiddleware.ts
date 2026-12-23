import type { ApiErrorCode } from '@shopsphere/shared';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { IMAGE_EXTENSIONS, IMAGE_MIME_TYPES, uploadConfig } from '../config/uploadConfig.ts';
import { safeFileLabel, type IncomingImage } from '../services/imageStorage.ts';
import { fail } from '../utils/apiResponse.ts';
import { rejectUnsafeInput } from './sanitizeMiddleware.ts';

// Receives product photos sent as multipart/form-data (field "images", up to
// MAX_PRODUCT_IMAGES files of MAX_IMAGE_SIZE_MB each). JSON requests pass straight through.
//
// Storage: with Cloudinary (the default) files stay in memory and are streamed to Cloudinary.
// With IMAGE_STORAGE_PROVIDER=local, Multer's DiskStorage writes them to a temporary folder
// under a random name; they are read back for checking and the temp files are removed at once.
// Either way the next step (validateImageFiles) checks the real bytes, not the browser's claims.

type AuthUser = { id: string; role: string };

const reject = (res: Response, status: number, code: ApiErrorCode, message: string, field = 'images') =>
  fail(res, status, code, message, { errors: { [field]: message } });

const tooMany = (max: number) => `You can upload at most ${max} ${max === 1 ? 'photo' : 'photos per product'}`;

const multerError = (err: unknown, maxImages: number, maxBytes: number, fields: readonly string[]) => {
  if (err instanceof multer.MulterError) {
    switch (err.code) {
      case 'LIMIT_FILE_SIZE':
        return [413, 'IMAGE_TOO_LARGE', `Each photo must be ${Math.round(maxBytes / 1024 / 102.4) / 10} MB or smaller`] as const;
      case 'LIMIT_FILE_COUNT':
        return [400, 'TOO_MANY_IMAGES', tooMany(maxImages)] as const;
      case 'LIMIT_UNEXPECTED_FILE':
        return fields.includes(err.field ?? '')
          ? ([400, 'TOO_MANY_IMAGES', tooMany(fields.length > 1 ? 1 : maxImages)] as const)
          : ([400, 'UNEXPECTED_FILE', `Photos must be sent in the ${fields.map((f) => `"${f}"`).join(' or ')} field`] as const);
      default:
        return [400, 'INVALID_UPLOAD', 'The upload could not be read'] as const;
    }
  }
  if (err instanceof UnsupportedType) return [415, 'UNSUPPORTED_IMAGE_TYPE', err.message] as const;
  return [400, 'INVALID_UPLOAD', 'The upload could not be read. Please try again.'] as const;
};

class UnsupportedType extends Error {
  /** The form field the file came in. */
  field: string;
  constructor(message: string, field: string) {
    super(message);
    this.field = field;
  }
}

const tempName = () => `${crypto.randomUUID()}.upload`;

/**
 * Parses photos from a multipart request into `req.files` as in-memory buffers.
 * Only `role` may upload files; everyone else gets 403 before any byte is stored.
 * `named`: one photo in each of these fields, instead of a list in "images".
 */
const imageUpload = (maxFiles?: number, allowed = 'admin', named?: readonly string[]) => (req: Request, res: Response, next: NextFunction) => {
  if (!req.is('multipart/form-data')) return next();
  const { role } = (req as Request & { user: AuthUser }).user;
  if (role !== allowed) {
    return fail(res, 403, 'FORBIDDEN', 'Only admins can upload photos. Use a photo link instead.');
  }

  const cfg = { ...uploadConfig(), ...(maxFiles && { maxImages: maxFiles }) };
  const tempDir = path.join(cfg.localDir, '.incoming');
  const storage =
    cfg.provider === 'local'
      ? multer.diskStorage({
          destination: (_req, _file, cb) => {
            fs.mkdir(tempDir, { recursive: true }).then(() => cb(null, tempDir), (err) => cb(err as Error, tempDir));
          },
          // Never the browser's file name: a random one, so names can't collide or escape the folder.
          filename: (_req, _file, cb) => cb(null, tempName()),
        })
      : multer.memoryStorage();

  const form = multer({
    storage,
    limits: {
      fileSize: cfg.maxBytes,
      files: cfg.maxImages,
      fields: 40,
      fieldSize: 64 * 1024,
      parts: cfg.maxImages + 40,
    },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).slice(1).toLowerCase();
      const typeOk = (IMAGE_MIME_TYPES as readonly string[]).includes(file.mimetype);
      const extOk = !ext || (IMAGE_EXTENSIONS as readonly string[]).includes(ext);
      if (typeOk && extOk) return cb(null, true);
      cb(new UnsupportedType(`“${safeFileLabel(file.originalname)}” isn’t a JPG, PNG or WEBP image`, file.fieldname));
    },
  });
  const upload = named ? form.fields(named.map((name) => ({ name, maxCount: 1 }))) : form.array('images', cfg.maxImages);

  upload(req, res, async (err?: unknown) => {
    const files = Array.isArray(req.files) ? req.files : Object.values(req.files ?? {}).flat();
    try {
      if (err) {
        const [status, code, message] = multerError(err, cfg.maxImages, cfg.maxBytes, named ?? ['images']);
        const { field = '' } = err as { field?: string };
        return reject(res, status, code, message, named?.includes(field) ? field : 'images');
      }
      // Disk storage: read the temp files back into memory (they are removed in `finally`).
      const images: IncomingImage[] = await Promise.all(
        files.map(async (f) => ({
          buffer: f.buffer ?? (await fs.readFile(f.path)),
          size: f.size,
          mimetype: f.mimetype,
          originalname: f.originalname,
          field: f.fieldname,
        })),
      );
      (req as Request & { images?: IncomingImage[] }).images = images;
      // The form's text fields were only read now: the same checks as for JSON bodies.
      rejectUnsafeInput(req, res, next);
    } catch (readErr) {
      next(readErr);
    } finally {
      await Promise.all(files.filter((f) => f.path).map((f) => fs.rm(f.path, { force: true }).catch(() => {})));
    }
  });
};

/** Product photos: up to MAX_PRODUCT_IMAGES. */
export const productImageUpload = imageUpload();

/** Checking one photo for copies (docs/COPIED_PHOTOS.md): admins may upload it; sellers send a photo link (JSON). */
export const photoCheckUpload = imageUpload(1);

/** A category's picture: one file. */
export const categoryImageUpload = imageUpload(1);

/** A brand's pictures: one file each in "logo" and "banner". */
export const brandImageUpload = imageUpload(2, 'admin', ['logo', 'banner']);

/** A shop's logo or banner, by its seller: one file. */
export const shopPhotoUpload = imageUpload(1, 'seller');

/** The photos parsed by the upload middleware (empty for JSON requests). */
export const uploadedImages = (req: Request) => (req as Request & { images?: IncomingImage[] }).images ?? [];
