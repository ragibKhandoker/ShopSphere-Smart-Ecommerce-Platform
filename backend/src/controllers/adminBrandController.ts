import type {
  AdminBrandListResponse,
  AdminBrandResponse,
  ApiErrorCode,
  DeleteBrandResponse,
  SaveBrandResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { uploadConfig } from '../config/uploadConfig.ts';
import { uploadedImages } from '../middleware/uploadMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import Brand, { brandKey, type BrandPicture } from '../models/Brand.ts';
import Product from '../models/Product.js';
import { audit } from '../services/auditLog.ts';
import {
  freeBrandSlug,
  getAdminBrand,
  linkProductsByName,
  listAdminBrands,
  moveProducts,
  renameOnProducts,
  type BrandDoc,
} from '../services/brands.ts';
import { ImageError, cleanupUploadedImages, uploadImage, validateImageFiles, type CheckedImage, type StoredImage } from '../services/imageStorage.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import {
  brandRequest,
  brandStatusRequest,
  createBrandRequest,
  deleteBrandRequest,
  listAdminBrandsRequest,
  updateBrandRequest,
} from '../validators/brandValidator.ts';

// Brand management. Admins only (the routes check the role); customers read brands through brandController.ts.

const fieldError = (res: Response, status: number, code: ApiErrorCode, field: string, message: string) =>
  fail(res, status, code, message, { errors: { [field]: message } });

const notFound = (res: Response) => fail(res, 404, 'BRAND_NOT_FOUND', 'Brand not found');
const nameTaken = (res: Response) => fieldError(res, 409, 'DUPLICATE_NAME', 'name', 'There is already a brand with this name');
const slugTaken = (res: Response) => fieldError(res, 409, 'DUPLICATE_SLUG', 'slug', 'Another brand already uses this slug');

/** Two admins saving the same name or slug at once: the unique indexes decide. True when it was that (and answered). */
const answeredDuplicate = (res: Response, err: unknown) => {
  const { code, keyPattern } = err as { code?: number; keyPattern?: Record<string, unknown> };
  if (code !== 11000) return false;
  if (keyPattern?.slug) slugTaken(res);
  else nameTaken(res);
  return true;
};

const plural = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`;

// ---------- Reading ----------

// GET /api/v1/admin/brands?search=&status=&page=&limit=
export const getAdminBrands = async (req: Request, res: Reply<AdminBrandListResponse>) => {
  res.json({ success: true, ...(await listAdminBrands(validated(req, listAdminBrandsRequest).query)) });
};

// GET /api/v1/admin/brands/:id   (fills the edit form)
export const getBrandForAdmin = async (req: Request, res: Reply<AdminBrandResponse>) => {
  const brand = await getAdminBrand(validated(req, brandRequest).params.id);
  if (!brand) return notFound(res);
  res.json({ success: true, brand });
};

/** The answer after a change: the brand as the admin list shows it. */
const sendSaved = async (
  res: Reply<SaveBrandResponse>,
  status: number,
  id: unknown,
  message: string,
  { linkedProducts = 0, warning = '' } = {},
) => {
  const brand = await getAdminBrand(id);
  if (!brand) return notFound(res); // deleted by someone else a moment ago
  const linked = linkedProducts ? ` ${plural(linkedProducts)} already named “${brand.name}” now ${linkedProducts === 1 ? 'belongs' : 'belong'} to it.` : '';
  res.status(status).json({ success: true, message: `${message}.${linked}`, brand, linkedProducts, ...(warning && { storage: { warning } }) });
};

// ---------- Pictures ----------

const PICTURES = ['logo', 'banner'] as const;
type Picture = (typeof PICTURES)[number];
type Stored = Partial<Record<Picture, StoredImage>>;

const discard = (stored: Stored) => cleanupUploadedImages(Object.values(stored), { checkReferences: false });

/** Checks and stores the uploaded logo and banner, if any. Answers and returns null when that fails. */
const storePictures = async (req: Request, res: Response): Promise<{ stored: Stored; warning: string } | null> => {
  const cfg = { ...uploadConfig(), maxImages: 1, cloudinaryFolder: 'brands' };
  const stored: Stored = {};
  let warning = '';
  let current: Picture = 'logo';
  try {
    // Both are checked before either is stored.
    const checked: { name: Picture; file: CheckedImage }[] = [];
    for (const name of PICTURES) {
      current = name;
      const files = await validateImageFiles(uploadedImages(req).filter((f) => f.field === name), cfg);
      checked.push(...files.map((file) => ({ name, file })));
    }
    for (const { name, file } of checked) {
      current = name;
      const { image, fallbackReason } = await uploadImage(file, cfg);
      stored[name] = image;
      if (fallbackReason) warning = 'Cloudinary was unavailable, so the pictures were saved on the server instead.';
    }
    return { stored, warning };
  } catch (err) {
    await discard(stored);
    if (!(err instanceof ImageError)) throw err;
    fieldError(res, err.status, err.code, current, err.message);
    return null;
  }
};

const uploaded = ({ secure_url, public_id, provider }: StoredImage): BrandPicture => ({ secure_url, public_id, provider });

/** What to save for the pictures: an uploaded file wins over a link; '' removes the picture. */
const pictureFields = (stored: Stored, links: Partial<Record<Picture, string>>, now: Partial<Record<Picture, BrandPicture | null>> = {}) => {
  const set: Partial<Record<Picture, BrandPicture | null>> = {};
  for (const name of PICTURES) {
    const [file, link] = [stored[name], links[name]];
    if (file) set[name] = uploaded(file);
    else if (link === '') set[name] = null;
    else if (link !== undefined && link !== now[name]?.secure_url) set[name] = { secure_url: link, public_id: '', provider: 'external' };
  }
  return set;
};

// ---------- Changing ----------

// POST /api/v1/brands   JSON, or multipart/form-data with the fields in "data" and files in "logo" and "banner".
export const createBrand = async (req: Request, res: Reply<SaveBrandResponse>) => {
  const { name, slug, logo, banner, ...fields } = validated(req, createBrandRequest).body;
  const nameKey = brandKey(name);
  if (await Brand.exists({ nameKey })) return nameTaken(res);
  if (slug && (await Brand.exists({ slug }))) return slugTaken(res);

  const pictures = await storePictures(req, res);
  if (!pictures) return;

  let brand: BrandDoc;
  try {
    brand = await Brand.create({
      ...fields,
      name,
      nameKey,
      slug: slug || (await freeBrandSlug(name)),
      ...pictureFields(pictures.stored, { logo, banner }),
    });
  } catch (err) {
    await discard(pictures.stored);
    if (answeredDuplicate(res, err)) return;
    throw err;
  }
  const linkedProducts = await linkProductsByName(brand);
  audit(req, { action: 'brand.created', category: 'business', description: `Brand created: ${name}`, resourceType: 'brand', resourceId: brand._id, metadata: { name, slug: brand.slug, linkedProducts } });
  await sendSaved(res, 201, brand._id, 'Brand created', { linkedProducts, warning: pictures.warning });
};

// PUT /api/v1/brands/:id   Only the fields sent are changed. logo / banner: '' removes the picture.
export const updateBrand = async (req: Request, res: Reply<SaveBrandResponse>) => {
  const { params, body } = validated(req, updateBrandRequest);
  const { slug, logo, banner, ...fields } = body;
  const current = await Brand.findById(params.id).lean<BrandDoc>();
  if (!current) return notFound(res);

  const name = fields.name ?? current.name;
  const nameKey = brandKey(name);
  // An emptied slug keeps the old one: renaming a brand keeps its links working.
  const newSlug = slug || current.slug;
  if (nameKey !== current.nameKey && (await Brand.exists({ nameKey, _id: { $ne: current._id } }))) return nameTaken(res);
  if (newSlug !== current.slug && (await Brand.exists({ slug: newSlug }))) return slugTaken(res);

  const pictures = await storePictures(req, res);
  if (!pictures) return;
  const photos = pictureFields(pictures.stored, { logo, banner }, current);

  // The document as it was: two admins changing a picture at once each delete the one they replaced.
  let before: BrandDoc | null;
  try {
    before = await Brand.findOneAndUpdate(
      { _id: current._id },
      { $set: { ...fields, name, nameKey, slug: newSlug, ...photos } },
      { returnDocument: 'before', runValidators: true },
    ).lean<BrandDoc>();
  } catch (err) {
    await discard(pictures.stored);
    if (answeredDuplicate(res, err)) return;
    throw err;
  }
  if (!before) {
    await discard(pictures.stored);
    return notFound(res);
  }

  let linkedProducts = 0;
  if (name !== before.name) {
    await renameOnProducts({ _id: before._id, name });
    linkedProducts = await linkProductsByName({ _id: before._id, name });
  }
  const replaced = PICTURES.flatMap((p) => (p in photos && before[p] ? [before[p]] : []));
  if (replaced.length) await cleanupUploadedImages(replaced);

  const changed = [...new Set([...Object.keys(body), ...Object.keys(pictures.stored)])];
  audit(req, { action: 'brand.updated', category: 'business', description: `Brand updated: ${name}`, resourceType: 'brand', resourceId: before._id, metadata: { name, fields: changed.join(', ') } });
  await sendSaved(res, 200, before._id, 'Brand updated', { linkedProducts, warning: pictures.warning });
};

// PATCH /api/v1/brands/:id/status   body: { isActive }   Its products stay in the shop either way.
export const updateBrandStatus = async (req: Request, res: Reply<SaveBrandResponse>) => {
  const { params, body } = validated(req, brandStatusRequest);
  const brand = await Brand.findByIdAndUpdate(params.id, { $set: { isActive: body.isActive } }, { returnDocument: 'after' }).lean<BrandDoc>();
  if (!brand) return notFound(res);
  const done = body.isActive ? 'activated' : 'deactivated';
  audit(req, { action: 'brand.status_changed', category: 'business', description: `Brand ${done}: ${brand.name}`, resourceType: 'brand', resourceId: brand._id, metadata: { name: brand.name, isActive: body.isActive } });
  await sendSaved(res, 200, brand._id, `Brand ${done}`);
};

// DELETE /api/v1/brands/:id?moveProductsTo=<brand id> | ?removeFromProducts=true
// Refused while products belong to it, unless the request says what happens to them. No product is deleted.
export const deleteBrand = async (req: Request, res: Reply<DeleteBrandResponse>) => {
  const { params, query } = validated(req, deleteBrandRequest);
  const brand = await Brand.findById(params.id).lean<BrandDoc>();
  if (!brand) return notFound(res);

  let target: BrandDoc | null = null;
  if (query.moveProductsTo !== undefined) {
    target = query.moveProductsTo === params.id ? null : await Brand.findById(query.moveProductsTo).lean<BrandDoc>();
    if (!target) return fieldError(res, 400, 'INVALID_TARGET', 'moveProductsTo', 'Choose another existing brand to move the products to');
  }
  const decided = Boolean(target || query.removeFromProducts);
  const productCount = await Product.countDocuments({ brandId: brand._id });
  if (productCount && !decided) {
    return fail(
      res,
      409,
      'BRAND_HAS_PRODUCTS',
      `“${brand.name}” has ${plural(productCount)} (drafts and archived ones count too). Move them to another brand, or leave them without one, to delete it.`,
      { productCount },
    );
  }

  const original = await Brand.findByIdAndDelete(brand._id).lean<BrandDoc>();
  if (!original) return notFound(res);
  const changed = decided ? await moveProducts(brand._id, target) : 0;
  // Someone gave it a product during the delete: put it back, so no product points to a brand that is gone.
  if (await Product.exists({ brandId: brand._id })) {
    await Brand.create(original);
    return fail(res, 409, 'BRAND_IN_USE', `“${brand.name}” was just given a new product, so it wasn’t deleted. Reload the list and try again.`);
  }

  const pictures = PICTURES.flatMap((p) => (original[p] ? [original[p]] : []));
  if (pictures.length) await cleanupUploadedImages(pictures);
  audit(req, { action: 'brand.deleted', category: 'business', status: 'WARNING', severity: 'low', description: `Brand deleted: ${brand.name}`, resourceType: 'brand', resourceId: brand._id, metadata: { name: brand.name, products: changed, movedTo: target?.name ?? '' } });

  const what = !changed ? '' : target ? ` ${plural(changed)} moved to “${target.name}”.` : ` ${plural(changed)} now ${changed === 1 ? 'has' : 'have'} no brand.`;
  res.json({ success: true, message: `Brand deleted.${what}`, changedProducts: changed });
};
