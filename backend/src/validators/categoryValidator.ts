// Checks for creating / editing a category. Only the fields listed here are ever saved.
import { slugify } from '../models/Product.js';

export interface CategoryInput {
  name: string;
  /** '' or absent: made from the name. */
  slug: string;
  description: string;
  image: string;
  parentId: string | null;
  isActive: boolean;
  order: number;
  seoTitle: string;
  seoDescription: string;
}

type Errors = Record<string, string>;

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID_RE = /^[0-9a-f]{24}$/i;
const UNSAFE = /[<>{}$]/;
const str = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');

/** The slug a name turns into, or '' when it has no Latin letters or numbers (e.g. a Bangla name). */
export const slugFromName = (name: string) => slugify(name, '');

/** `partial`: an edit, where only the fields sent are checked and changed. */
export const validateCategory = (body: Record<string, unknown> = {}, { partial = false } = {}) => {
  const errors: Errors = {};
  const data: Partial<CategoryInput> = {};
  const sent = (key: string) => body[key] !== undefined;

  if (!partial || sent('name')) {
    const name = str(body.name);
    if (name.length < 2 || name.length > 60) errors.name = 'Category name must be 2–60 characters';
    else if (UNSAFE.test(name)) errors.name = 'Category name contains invalid characters';
    else data.name = name;
  }

  if (sent('slug')) {
    const slug = str(body.slug).toLowerCase();
    if (slug && (slug.length > 80 || !SLUG_RE.test(slug))) {
      errors.slug = 'Slug can only have lowercase letters, numbers and single dashes (e.g. mens-fashion)';
    } else data.slug = slug;
  }
  if (!partial && data.name && !data.slug && !errors.slug && !slugFromName(data.name)) {
    errors.slug = 'Type a slug in English letters for this name (e.g. mens-fashion)';
  }

  for (const [field, max, label] of [
    ['description', 500, 'Description'],
    ['seoTitle', 70, 'SEO title'],
    ['seoDescription', 170, 'SEO description'],
  ] as const) {
    if (!sent(field)) continue;
    const value = str(body[field]);
    if (value.length > max) errors[field] = `${label} must be at most ${max} characters`;
    else if (UNSAFE.test(value)) errors[field] = `${label} contains invalid characters`;
    else data[field] = value;
  }

  // A picture link. Uploaded files come separately; '' removes the picture.
  if (sent('image')) {
    const image = str(body.image);
    let ok = image === '';
    if (!ok) {
      try {
        ok = ['https:', 'http:'].includes(new URL(image).protocol) && image.length <= 500;
      } catch {
        ok = false;
      }
    }
    if (!ok) errors.image = 'Enter an image link starting with https://';
    else data.image = image;
  }

  if (sent('parentId')) {
    const parent = body.parentId;
    if (parent === null || parent === '') data.parentId = null;
    else if (typeof parent !== 'string' || !ID_RE.test(parent)) errors.parentId = 'Choose a parent category from the list';
    else data.parentId = parent.toLowerCase();
  }

  if (sent('isActive')) {
    if (typeof body.isActive !== 'boolean') errors.isActive = 'Status must be active or inactive';
    else data.isActive = body.isActive;
  }

  if (sent('displayOrder')) {
    const order = typeof body.displayOrder === 'number' ? body.displayOrder : Number(str(body.displayOrder) || NaN);
    if (!Number.isInteger(order) || order < 0 || order > 9999) errors.displayOrder = 'Display order must be a whole number from 0 to 9999';
    else data.order = order;
  }

  return { data, errors };
};
