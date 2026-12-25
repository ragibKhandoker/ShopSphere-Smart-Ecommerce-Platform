// The admin form's photo list: photos the product already has and new files to upload,
// in display order, with one primary photo. Checked here for quick feedback; the server
// checks everything again (including each file's real bytes).
import type { ImageSettings } from '@shopsphere/shared';
import type { ImageLayoutEntry, ProductImage } from '../types/adminProduct.ts';

export const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const ACCEPTED_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'];
export const ACCEPT_ATTR = '.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp';

/** The server's photo settings; before they have loaded, just the default limits. */
export type UploadLimits = Pick<ImageSettings, 'maxImages' | 'maxBytes'> & Partial<Pick<ImageSettings, 'storage'>>;

export const DEFAULT_LIMITS: UploadLimits = { maxImages: 5, maxBytes: 5 * 1024 * 1024 };

export type GalleryItem =
  | { key: string; kind: 'existing'; image: ProductImage; primary: boolean }
  | { key: string; kind: 'new'; file: File; preview: string; primary: boolean };

/** Same file picked again (name, size and date match). */
const fileKey = (f: File) => `${f.name}:${f.size}:${f.lastModified}`;

export const formatBytes = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const shortName = (name: string) => (name.length > 40 ? `${name.slice(0, 18)}…${name.slice(-18)}` : name);

const isImage = (f: File) => {
  const ext = f.name.split('.').pop()?.toLowerCase() ?? '';
  return ACCEPTED_TYPES.includes(f.type) && (!f.name.includes('.') || ACCEPTED_EXTENSIONS.includes(ext));
};

/**
 * Splits picked files into the ones that can be added and readable problems with the rest.
 * `slots`: how many more photos fit.
 */
export function checkFiles(files: File[], current: GalleryItem[], limits: UploadLimits, slots = limits.maxImages - current.length) {
  const errors: string[] = [];
  const accepted: File[] = [];
  const taken = new Set(current.flatMap((i) => (i.kind === 'new' ? [fileKey(i.file)] : [])));
  for (const file of files) {
    const name = shortName(file.name);
    if (!isImage(file)) errors.push(`“${name}” isn’t a JPG, PNG or WEBP image.`);
    else if (file.size > limits.maxBytes) errors.push(`“${name}” is ${formatBytes(file.size)}; the limit is ${formatBytes(limits.maxBytes)} per photo.`);
    else if (file.size === 0) errors.push(`“${name}” is empty.`);
    else if (taken.has(fileKey(file))) errors.push(`“${name}” is already added.`);
    else if (accepted.length >= slots) {
      errors.push(`Only ${limits.maxImages} photos per product: “${name}” wasn’t added.`);
    } else {
      taken.add(fileKey(file));
      accepted.push(file);
    }
  }
  return { accepted, errors };
}

/**
 * Splits off the photos the browser can't open, with a message for each. Files `checkFiles` refuses anyway
 * (other types, too large) stay in `readable`. The server checks again, more strictly.
 */
export async function checkReadable(files: File[], limits: UploadLimits) {
  const readable: File[] = [];
  const errors: string[] = [];
  // One at a time: an open photo takes a lot of memory.
  for (const file of files) {
    try {
      if (isImage(file) && file.size > 0 && file.size <= limits.maxBytes) (await createImageBitmap(file)).close();
      readable.push(file);
    } catch {
      errors.push(`“${shortName(file.name)}” is damaged and can’t be opened. Please choose another photo.`);
    }
  }
  return { readable, errors };
}

let counter = 0;
export const newItem = (file: File, primary = false): GalleryItem => ({
  key: `new-${++counter}`,
  kind: 'new',
  file,
  preview: URL.createObjectURL(file),
  primary,
});

export const existingItems = (images: ProductImage[]): GalleryItem[] =>
  [...images]
    .sort((a, b) => a.order - b.order)
    .map((image) => ({ key: `img-${image.id}`, kind: 'existing', image, primary: image.isPrimary }));

/** Exactly one primary photo: the first marked one, else the first photo. */
export const withOnePrimary = (items: GalleryItem[]): GalleryItem[] => {
  const at = Math.max(0, items.findIndex((i) => i.primary));
  return items.map((item, i) => (item.primary === (i === at) ? item : { ...item, primary: i === at }));
};

/** The layout and the new files to send: file numbers follow the order of `files`. */
export function toLayout(items: GalleryItem[]): { layout: ImageLayoutEntry[]; files: File[] } {
  const files: File[] = [];
  const layout = items.map((item): ImageLayoutEntry => {
    if (item.kind === 'existing') return { id: item.image.id, primary: item.primary };
    files.push(item.file);
    return { file: files.length - 1, primary: item.primary };
  });
  return { layout, files };
}

export const itemSrc = (item: GalleryItem) => (item.kind === 'new' ? item.preview : item.image.secure_url);
