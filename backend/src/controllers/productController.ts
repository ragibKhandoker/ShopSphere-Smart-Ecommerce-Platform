import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { uploadConfig } from '../config/uploadConfig.ts';
import { uploadedImages } from '../middleware/uploadMiddleware.ts';
import Product, { LISTED, LIVE } from '../models/Product.js';
import {
  ImageError,
  cleanupUploadedImages,
  uploadMultipleImages,
  validateImageFiles,
  type CheckedImage,
  type StoredImage,
} from '../services/imageStorage.ts';
import {
  LEGACY_IMAGE_ID,
  defaultImageLayout,
  parseImageLayout,
  reorderProductImages,
  type ExistingImage,
  type LayoutEntry,
} from '../utils/productImages.ts';
import { loadCategoryTree, visibleSubtree } from '../services/categoryTree.ts';
import { SORTS, escapeRegex, listProductPage, parseProductFilters, parseSort } from '../services/productListing.ts';
import { forgetProduct } from '../services/wishlist.ts';
import { priceRuleError, validateProduct } from '../validators/productValidator.ts';

// Products: anyone can browse; admins and approved sellers manage them.
// A seller can only change their own products; admins can change any product.
//
// Photos (admins): sent as multipart/form-data, see docs/PRODUCTS.md. The order of work
// keeps the product and its photos consistent:
//   1. check the request, 2. upload new photos, 3. save the product,
//   4. only then delete the photos it no longer uses.
// If saving fails, the new uploads are removed and the product keeps its old photos.

type AuthUser = { id: string; role: 'customer' | 'seller' | 'admin' };
type Doc = InstanceType<typeof Product>;
const authUser = (req: Request) => (req as Request & { user: AuthUser }).user;

const notFound = (res: Response) => res.status(404).json({ success: false, code: 'PRODUCT_NOT_FOUND', message: 'Product not found' });

const validationError = (res: Response, errors: Record<string, string>, code = 'VALIDATION_ERROR') =>
  res.status(400).json({ success: false, code, message: Object.values(errors)[0], errors });

/**
 * The categories a product may be put in. Sellers choose from the visible ones; `current`
 * lets them still edit a product whose category an admin has hidden since.
 */
const allowedCategories = async (admin: boolean, current?: string) =>
  (await loadCategoryTree()).all.filter((c) => admin || c.visible || c.slug === current).map((c) => c.slug);

// GET /api/products
// Query: search, category (slug; its sub-categories are included), flashSale, bestSeller, newArrival,
// featured (=true), ids (comma-separated), sort, page, limit, and the filters and sorting of the
// category pages (minPrice, maxPrice, brand, rating, inStock, sortBy, sortOrder)
export const getProducts = async (req: Request, res: Response) => {
  const q = req.query as Record<string, string | undefined>;
  const { filter: chosen, error: filterError } = parseProductFilters(req.query);
  const { sort, error: sortError } = parseSort(req.query);
  if (filterError || sortError) return res.status(400).json({ success: false, code: 'INVALID_QUERY', message: filterError ?? sortError });
  const filter: Record<string, unknown> = { ...LISTED, ...chosen };

  // A specific set of products, e.g. the items saved in a wishlist. Invalid ids are ignored.
  if (typeof q.ids === 'string') {
    const valid = q.ids
      .split(',')
      .map((s) => s.trim())
      .filter((s) => mongoose.isValidObjectId(s))
      .slice(0, 100);
    filter._id = { $in: valid };
    // A saved item stays visible even when unlisted: the customer already has its link.
    delete filter.visibility;
  }

  if (typeof q.search === 'string' && q.search.trim()) {
    const re = new RegExp(escapeRegex(q.search.trim().slice(0, 80)), 'i');
    filter.$or = [{ title: re }, { brand: re }, { category: re }, { tags: q.search.trim().toLowerCase() }];
  }
  if (typeof q.category === 'string' && q.category) {
    // An unknown or hidden category has no products to show.
    const node = (await loadCategoryTree()).bySlug.get(q.category.toLowerCase());
    filter.categoryId = { $in: node?.visible ? visibleSubtree(node).map((c) => c._id) : [] };
  }
  if (q.flashSale === 'true') filter.isFlashSale = true;
  if (q.bestSeller === 'true') filter.isBestSeller = true;
  if (q.newArrival === 'true') filter.isNewArrival = true;
  if (q.featured === 'true') filter.isFeatured = true;

  res.json(await listProductPage(filter, sort ?? SORTS[q.sort ?? ''] ?? { reviews: -1 }, q, 50));
};

// GET /api/products/brands
export const getBrands = async (_req: Request, res: Response) => {
  const brands = await Product.aggregate([
    { $match: LISTED },
    { $group: { _id: '$brand', count: { $sum: 1 } } },
    { $sort: { count: -1, _id: 1 } },
    { $project: { _id: 0, name: '$_id', count: 1 } },
  ]);
  res.json(brands);
};

// GET /api/products/:id   (adds "Sold by": the seller's shop name only, and where it sits in the categories)
export const getProductById = async (req: Request, res: Response) => {
  if (!mongoose.isValidObjectId(req.params.id)) return notFound(res);
  const [product, tree] = await Promise.all([
    Product.findOne({ _id: req.params.id, ...LIVE }).populate('seller', 'seller.shopName seller.slug'),
    loadCategoryTree(),
  ]);
  if (!product) return notFound(res);

  const json = product.toJSON() as Record<string, unknown>;
  const shop = (product.seller as unknown as { seller?: { shopName: string; slug: string } } | null)?.seller;
  json.seller = shop ? { shopName: shop.shopName, slug: shop.slug } : null;
  // Main category first. Hidden categories are left out: their pages don't open.
  const node = product.categoryId ? tree.byId.get(String(product.categoryId)) : undefined;
  json.categoryPath = node
    ? [...node.ancestors, node].filter((c) => c.visible).map((c) => ({ id: c.id, name: c.name, slug: c.slug, path: c.path }))
    : [];
  res.json(json);
};

// ---------- Create / update helpers ----------

/**
 * The product fields of a request. Multipart requests from the admin form carry them as one
 * JSON text field, "data" (so numbers, lists and true/false keep their types); plain form
 * fields are read as they are.
 */
const readBody = (req: Request): { body: Record<string, unknown>; error?: string } => {
  const raw = (req.body ?? {}) as Record<string, unknown>;
  if (typeof raw.data !== 'string') return { body: raw };
  try {
    const parsed = JSON.parse(raw.data) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { body: {}, error: 'The product data could not be read' };
    return { body: parsed as Record<string, unknown> };
  } catch {
    return { body: {}, error: 'The product data could not be read' };
  }
};

const imageErrorResponse = (res: Response, err: ImageError) =>
  res.status(err.status).json({ success: false, code: err.code, message: err.message, errors: { images: err.message } });

/** Checks the uploaded files. Responds and returns null when they aren't acceptable. */
const checkFiles = (req: Request, res: Response): CheckedImage[] | null => {
  try {
    return validateImageFiles(uploadedImages(req));
  } catch (err) {
    if (err instanceof ImageError) {
      imageErrorResponse(res, err);
      return null;
    }
    throw err;
  }
};

/** Is this SKU used by another product? */
const skuTaken = (sku: string | undefined, exceptId?: unknown) =>
  sku ? Product.exists({ sku, ...(exceptId ? { _id: { $ne: exceptId } } : {}) }) : Promise.resolve(null);

const duplicateSku = (res: Response) =>
  res.status(409).json({
    success: false,
    code: 'DUPLICATE_SKU',
    message: 'Another product already uses this SKU',
    errors: { sku: 'Another product already uses this SKU' },
  });

const isDuplicateKey = (err: unknown, field: string) =>
  (err as { code?: number; keyPattern?: Record<string, unknown> })?.code === 11000 &&
  Boolean((err as { keyPattern?: Record<string, unknown> }).keyPattern?.[field]);

/** Uploads checked photos; responds and returns null if storage fails. */
const storeImages = async (res: Response, files: CheckedImage[]) => {
  try {
    return await uploadMultipleImages(files);
  } catch (err) {
    if (err instanceof ImageError) {
      imageErrorResponse(res, err);
      return null;
    }
    throw err;
  }
};

/** Tells the admin when photos had to be saved on the server's disk instead of Cloudinary. */
const storageNote = (fallback: number) =>
  fallback
    ? {
        storage: {
          fallback,
          warning: `Cloudinary was unavailable, so ${fallback === 1 ? '1 photo was' : `${fallback} photos were`} saved on the server instead.`,
        },
      }
    : {};

const saved = (product: Doc, admin: boolean) => {
  const json = product.toJSON() as Record<string, unknown>;
  if (!admin) delete json.costPrice;
  return json;
};

/** The product's current photos with their ids (an old single-photo product gets "legacy"). */
const existingImages = (product: Doc): ExistingImage[] => {
  const list = product.images.map((img) => ({ ...(img.toObject() as unknown as Omit<ExistingImage, 'id'>), id: String(img._id) }));
  if (!list.length && product.image) {
    return [{ id: LEGACY_IMAGE_ID, public_id: '', secure_url: String(product.image), provider: 'external', isPrimary: true, order: 0 }];
  }
  return list;
};

// ---------- Create ----------

// POST /api/products   (admin, or an approved seller: requireApprovedSeller runs first)
// JSON (sellers / admins with a photo link) or multipart/form-data with photos (admins).
export const createProduct = async (req: Request, res: Response) => {
  const { id, role } = authUser(req);
  const admin = role === 'admin';
  const { body, error: bodyError } = readBody(req);
  if (bodyError) return validationError(res, { data: bodyError });

  const files = checkFiles(req, res);
  if (!files) return;

  const { data, errors, priceField } = validateProduct(body, {
    canPromote: admin,
    requireDescription: admin && req.is('multipart/form-data') !== false,
    categories: await allowedCategories(admin),
  });
  const priceError = priceRuleError(data.price, data.oldPrice, priceField === 'discountPrice');
  if (priceError) errors[priceField] = priceError;

  // Photos: uploaded files (in layout order) or a photo link.
  let layout: LayoutEntry[] = defaultImageLayout([], files.length);
  if (files.length && body.imageLayout !== undefined) {
    const parsed = parseImageLayout(body.imageLayout, { existingIds: [], fileCount: files.length, max: uploadConfig().maxImages });
    if ('error' in parsed) errors.images = parsed.error;
    else layout = parsed.layout;
  }
  const status = data.status ?? 'active';
  if (!files.length && !data.image && status !== 'draft' && !errors.image) {
    errors.images = 'Add at least one product photo, or save the product as a draft';
  }
  if (Object.keys(errors).length) return validationError(res, errors);
  if (await skuTaken(data.sku)) return duplicateSku(res);

  const upload = await storeImages(res, files);
  if (!upload) return;

  const { image, sku, ...fields } = data;
  const images = files.length
    ? reorderProductImages([], upload.images, layout).images
    : image
      ? [{ public_id: '', secure_url: image, provider: 'external' as const, isPrimary: true, order: 0 }]
      : [];

  let product: Doc;
  try {
    product = await Product.create({
      ...fields,
      ...(sku && { sku }),
      images,
      ...(role === 'seller' && { seller: id }),
      isActive: true,
    });
  } catch (err) {
    // Nothing points to the new photos: remove them so no orphan files are left behind.
    await cleanupUploadedImages(upload.images, { checkReferences: false });
    if (isDuplicateKey(err, 'sku')) return duplicateSku(res);
    throw err;
  }

  const json = saved(product, admin);
  res.status(201).json({
    success: true,
    message: 'Product created successfully',
    data: { product: json },
    product: json,
    ...storageNote(upload.fallback),
  });
};

// ---------- Update ----------

// Loads a product the current user may change: any product for admins, own products for sellers.
// Someone else's product looks "not found" to a seller, so they can't learn which ids exist.
const loadEditable = async (req: Request) => {
  if (!mongoose.isValidObjectId(req.params.id)) return null;
  const { id, role } = authUser(req);
  const query = Product.findOne({ _id: req.params.id, ...(role === 'seller' && { seller: id }) });
  return role === 'admin' ? query.select('+costPrice') : query;
};

// PUT /api/products/:id
// Photos: "imageLayout" lists the photos to keep and the new files, in order (see utils/productImages.ts).
// Without it, existing photos stay as they are and new files are added at the end.
export const updateProduct = async (req: Request, res: Response) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ success: false, code: 'INVALID_PRODUCT_ID', message: 'Invalid product id' });
  }
  const product = await loadEditable(req);
  if (!product) return notFound(res);

  const { role } = authUser(req);
  const admin = role === 'admin';
  const { body, error: bodyError } = readBody(req);
  if (bodyError) return validationError(res, { data: bodyError });

  const files = checkFiles(req, res);
  if (!files) return;

  const { data, errors, clear, priceField } = validateProduct(body, {
    partial: true,
    canPromote: admin,
    categories: await allowedCategories(admin, product.category),
  });
  const priceError = priceRuleError(
    data.price ?? product.price,
    clear.oldPrice ? null : (data.oldPrice ?? (product.oldPrice as number | undefined)),
    priceField === 'discountPrice',
  );
  if (priceError) errors[priceField] = priceError;

  // The new photo list.
  const existing = existingImages(product);
  const { maxImages } = uploadConfig();
  let layout: LayoutEntry[] | null = null;
  let linkImage: StoredImage | null = null;
  if (body.imageLayout !== undefined) {
    const parsed = parseImageLayout(body.imageLayout, { existingIds: existing.map((i) => i.id), fileCount: files.length, max: maxImages });
    if ('error' in parsed) errors.images = parsed.error;
    else layout = parsed.layout;
  } else if (files.length) {
    layout = defaultImageLayout(existing, files.length);
    if (layout.length > maxImages) errors.images = `A product can have at most ${maxImages} photos`;
  } else if (data.image && data.image !== product.image) {
    // A new photo link (sellers' form) replaces the product's photos.
    linkImage = { public_id: '', secure_url: data.image, provider: 'external' };
  }
  const finalCount = layout ? layout.length : linkImage ? 1 : existing.length;
  const status = data.status ?? product.status;
  if (finalCount === 0 && status !== 'draft' && status !== 'archived' && !errors.images) {
    errors.images = 'Keep at least one photo, or save the product as a draft';
  }
  if (Object.keys(errors).length) return validationError(res, errors);
  if (data.sku && data.sku !== product.sku && (await skuTaken(data.sku, product._id))) return duplicateSku(res);

  // 2. Upload the new photos.
  const upload = await storeImages(res, files);
  if (!upload) return;

  // 3. Save. The old photos are untouched until this succeeds.
  const { image: _image, sku, ...fields } = data;
  let removed: StoredImage[] = [];
  product.set(fields);
  if (sku) product.set('sku', sku);
  if (clear.sku) product.set('sku', undefined);
  if (clear.oldPrice) product.set('oldPrice', undefined);
  if (clear.costPrice) product.set('costPrice', undefined);
  if (layout) {
    const next = reorderProductImages(existing, upload.images, layout);
    product.set('images', next.images);
    removed = next.removed;
  } else if (linkImage) {
    product.set('images', [{ ...linkImage, isPrimary: true, order: 0 }]);
    removed = existing;
  }

  try {
    await product.save();
  } catch (err) {
    await cleanupUploadedImages(upload.images, { checkReferences: false });
    if (isDuplicateKey(err, 'sku')) return duplicateSku(res);
    if ((err as Error)?.name === 'VersionError') {
      return res.status(409).json({
        success: false,
        code: 'EDIT_CONFLICT',
        message: 'Someone else saved this product a moment ago. Reload the page to see their changes, then try again.',
      });
    }
    throw err;
  }

  // 4. Saved: now remove the photos the product no longer uses (unless something else shows them).
  const cleanup = removed.length ? await cleanupUploadedImages(removed, { productId: product._id }) : null;

  const json = saved(product, admin);
  res.json({
    success: true,
    message: 'Product updated successfully',
    data: { product: json },
    product: json,
    ...storageNote(upload.fallback),
    ...(cleanup?.failed && { cleanup: { failed: cleanup.failed } }),
  });
};

// DELETE /api/products/:id   (past orders keep their own copy of the product's details)
export const deleteProduct = async (req: Request, res: Response) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ success: false, code: 'INVALID_PRODUCT_ID', message: 'Invalid product id' });
  }
  const product = await loadEditable(req);
  if (!product) return notFound(res);
  const images = existingImages(product);
  await product.deleteOne();
  await forgetProduct(product._id);
  // Photos an order still shows are kept, so order history keeps its pictures.
  await cleanupUploadedImages(images, { productId: product._id });
  res.json({ success: true, message: 'Product deleted' });
};
