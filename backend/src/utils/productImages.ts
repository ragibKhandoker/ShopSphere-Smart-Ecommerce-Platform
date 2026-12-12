import type { StoredImage } from '../services/imageStorage.ts';

// A product's photo list: which photos it keeps, in what order, and which one is the main
// (primary) photo. The form sends an "image layout": one entry per photo, in display order:
//
//   [{ "id": "<photo id>" }, { "file": 0, "primary": true }, { "id": "<photo id>" }]
//
// "id" keeps a photo the product already has; "file" is the n-th newly uploaded file.
// Photos left out are removed. A product made before multi-photo support has one photo,
// with the id "legacy".

export const LEGACY_IMAGE_ID = 'legacy';

export interface ProductImage extends StoredImage {
  _id?: string;
  isPrimary: boolean;
  order: number;
}

/** A photo the product already has, with its id. */
export interface ExistingImage extends ProductImage {
  id: string;
}

export type LayoutEntry = { id: string; primary?: boolean } | { file: number; primary?: boolean };

/**
 * Checks a layout sent by the form. Every new file must appear exactly once, every
 * existing photo at most once, and the total must stay within `max`.
 */
export const parseImageLayout = (
  raw: unknown,
  { existingIds, fileCount, max }: { existingIds: string[]; fileCount: number; max: number },
): { layout: LayoutEntry[] } | { error: string } => {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return { error: 'The photo order could not be read' };
    }
  }
  if (!Array.isArray(value)) return { error: 'The photo order could not be read' };
  if (value.length > max) return { error: `A product can have at most ${max} photos` };

  const usedIds = new Set<string>();
  const usedFiles = new Set<number>();
  const layout: LayoutEntry[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') return { error: 'The photo order could not be read' };
    const { id, file, primary } = entry as Record<string, unknown>;
    const isPrimary = primary === true;
    if (typeof id === 'string') {
      if (!existingIds.includes(id)) return { error: 'One of the photos no longer exists. Reload the page and try again.' };
      if (usedIds.has(id)) return { error: 'A photo is listed twice' };
      usedIds.add(id);
      layout.push({ id, primary: isPrimary });
    } else if (typeof file === 'number' && Number.isInteger(file) && file >= 0 && file < fileCount) {
      if (usedFiles.has(file)) return { error: 'A new photo is listed twice' };
      usedFiles.add(file);
      layout.push({ file, primary: isPrimary });
    } else {
      return { error: 'The photo order could not be read' };
    }
  }
  if (usedFiles.size !== fileCount) return { error: 'Every uploaded photo must have a place in the photo order' };
  return { layout };
};

/** The default layout: kept photos in their current order, then the new files. */
export const defaultImageLayout = (existing: ExistingImage[], fileCount: number): LayoutEntry[] => [
  ...existing.map((img) => ({ id: img.id, primary: img.isPrimary })),
  ...Array.from({ length: fileCount }, (_, file) => ({ file })),
];

/**
 * Builds the product's final photo list from the layout: numbered 0, 1, 2… in layout order,
 * with exactly one primary photo (the first marked one, else the first photo).
 * Returns the list and the existing photos that were left out (to delete after saving).
 */
export const reorderProductImages = (existing: ExistingImage[], uploaded: StoredImage[], layout: LayoutEntry[]) => {
  const byId = new Map(existing.map((img) => [img.id, img]));
  const picked = layout.map((entry) => {
    const source = 'id' in entry ? byId.get(entry.id) : uploaded[entry.file];
    if (!source) throw new Error('Image layout refers to a missing photo');
    const { public_id, secure_url, provider, width, height, format, bytes } = source;
    // Kept photos keep their id, so a form opened elsewhere can still refer to them.
    const keepId = 'id' in entry && entry.id !== LEGACY_IMAGE_ID ? { _id: entry.id } : {};
    return { ...keepId, public_id, secure_url, provider, width, height, format, bytes, primary: Boolean(entry.primary) };
  });
  const primaryAt = Math.max(0, picked.findIndex((p) => p.primary));
  const images: ProductImage[] = picked.map(({ primary: _primary, ...img }, order) => ({ ...img, isPrimary: order === primaryAt, order }));

  const keptIds = new Set(layout.flatMap((entry) => ('id' in entry ? [entry.id] : [])));
  const removed = existing.filter((img) => !keptIds.has(img.id));
  return { images, removed };
};
