import type { ApiMessage, BrandListResponse, ImageLayoutEntry, ProductListResponse, ProductResponse, SaveProductResponse, SearchSuggestionsResponse, ValidationErrors } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { LOCAL_URL_PREFIX, uploadConfig } from '../config/uploadConfig.ts';
import { uploadedImages } from '../middleware/uploadMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import mongoose from 'mongoose';
import Product, { LISTED } from '../models/Product.js';
import { clearRecommendationCache } from '../services/recommendations.ts';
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
} from '../utils/productImages.ts';
import { audit } from '../services/auditLog.ts';
import { brandPageOf, brandsInShop, resolveProductBrand } from '../services/brands.ts';
import { loadCategoryTree } from '../services/categoryTree.ts';
import { activeFlashDeal, listProductPage, liveProduct, productFacets, productFilter, productOrder, productSearch, suggestProducts } from '../services/productListing.ts';
import { tell } from '../services/noticeDelivery.ts';
import { forgetInCarts } from '../services/cart.ts';
import { productsChanged } from '../services/productEvents.ts';
import { kickEmbeddingWorker } from '../services/semanticSearch/embeddingJobs.ts';
import { forgetProductPhotos, indexProductPhotos } from '../services/imageHashing/copied-photo-detection.service.ts';
import { forgetPriceAnomaly, recordPriceChange } from '../services/priceAnomaly/priceAnomalyRecords.service.ts';
import { invalidatePriceStats } from '../services/priceAnomaly/priceAnomalyDetection.service.ts';
import { moderateBeforeSave, recordModeration, sellerSummary, type PendingModeration } from '../services/listingModeration/listing-moderation.service.ts';
import { announceRestock, canBeBought, forgetStockNotifications } from '../services/stockNotifications.ts';
import { forgetProduct } from '../services/wishlist.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import { productJson } from '../utils/modelJson.ts';
import { shopProductJson } from '../services/campaignPricing.ts';
import { productReviewSummary } from '../services/reviews.ts';
import { canonicalExists } from '../services/seo/canonical.service.ts';
import { productNotice, type ProductChange } from '../views/notifications/index.ts';
import {
  createProductRequest,
  listProductsRequest,
  editedPrices,
  priceRuleError,
  productPageRequest,
  productRequest,
  suggestionsRequest,
  updateProductRequest,
} from '../validators/productValidator.ts';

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
type Id = mongoose.Types.ObjectId | string;
const authUser = (req: Request) => (req as Request & { user: AuthUser }).user;

const notFound = (res: Response) => fail(res, 404, 'PRODUCT_NOT_FOUND', 'Product not found');

/**
 * The schema has checked that the category exists. Sellers choose from the visible ones; `current`
 * lets them still edit a product whose category an admin has hidden since.
 */
const hiddenCategory = async (slug: string | undefined, admin: boolean, current?: string) =>
  !admin && slug !== undefined && slug !== current && !(await loadCategoryTree()).bySlug.get(slug)?.visible;

const NOT_IN_LIST = 'Choose a category from the list';

// GET /api/v1/products
// Query: search, the filters (category, brand, minPrice, maxPrice, rating, stock, deal), sort, page, limit,
// facets=true (adds the filter panel's options and counts), flashSale, bestSeller, newArrival, featured
// (=true), ids (comma-separated). See docs/PRODUCT_FILTERS.md.
export const getProducts = async (req: Request, res: Reply<ProductListResponse>) => {
  const { query: q } = validated(req, listProductsRequest);
  const base: Record<string, unknown> = { ...LISTED };

  // A specific set of products, e.g. the items saved in a wishlist. Invalid ids are ignored.
  if (q.ids) {
    base._id = { $in: q.ids.map((id) => new mongoose.Types.ObjectId(id)) };
    // A saved item stays visible even when unlisted: the customer already has its link.
    delete base.visibility;
  }

  // The carousels of the home page need no categories: they don't look them up.
  const tree = q.search || q.facets || q.category.length ? await loadCategoryTree() : null;
  const search = q.search && tree ? productSearch(q.search, tree) : undefined;
  Object.assign(base, search?.filter);
  if (q.bestSeller) base.isBestSeller = true;
  if (q.newArrival) base.isNewArrival = true;
  if (q.featured) base.isFeatured = true;
  // Deals that are running now: next to the search's own conditions, not in place of them.
  const scope = q.flashSale ? { $and: [base, activeFlashDeal()] } : base;

  const [list, facets] = await Promise.all([
    listProductPage(productFilter(scope, q, tree), productOrder(q, { reviews: -1 }, search?.score), q),
    q.facets && tree ? productFacets(scope, q, tree) : undefined,
  ]);
  res.json({ ...list, ...(facets && { facets }) });
};

const MIN_SEARCH = 2;

// GET /api/v1/products/search-suggestions?search=sam&category=&limit=8
// Best matches for the search box, while typing. `category` as in GET /api/v1/products.
export const getSearchSuggestions = async (req: Request, res: Reply<SearchSuggestionsResponse>) => {
  const { query } = validated(req, suggestionsRequest);
  const suggestions = query.search.length < MIN_SEARCH ? [] : await suggestProducts(query, await loadCategoryTree());
  res.json({ success: true, suggestions });
};

// GET /api/v1/products/brands   The brand names on products. The brands themselves: GET /api/v1/brands.
export const getBrands = async (_req: Request, res: Reply<BrandListResponse>) => {
  res.json(await brandsInShop());
};

// GET /api/v1/products/:id   (adds "Sold by": the seller's shop name only, and where it sits in the categories)
export const getProductById = async (req: Request, res: Reply<ProductResponse>) => {
  const { id } = validated(req, productPageRequest).params;
  const [product, tree] = await Promise.all([
    Product.findOne(liveProduct(id)).populate('seller', 'seller.shopName seller.slug'),
    loadCategoryTree(),
  ]);
  if (!product) return notFound(res);

  const shop = (product.seller as unknown as { seller?: { shopName: string; slug: string } } | null)?.seller;
  const [brandPage, reviewSummary, canonical] = await Promise.all([
    brandPageOf(product.brandId),
    productReviewSummary(product._id),
    // The page it is a copy of may have gone since: then it stands for itself again (docs/SEO.md).
    product.canonicalPath ? canonicalExists(product.canonicalPath, tree) : false,
  ]);
  // Main category first. Hidden categories are left out: their pages don't open.
  const node = product.categoryId ? tree.byId.get(String(product.categoryId)) : undefined;
  res.json({
    ...shopProductJson(product),
    seller: shop ? { shopName: shop.shopName, slug: shop.slug } : null,
    brandPage,
    reviewSummary,
    ...(!canonical && { canonicalPath: undefined }),
    categoryPath: node
      ? [...node.ancestors, node].filter((c) => c.visible).map((c) => ({ id: c.id, name: c.name, slug: c.slug, path: c.path }))
      : [],
  });
};

// ---------- Create / update helpers ----------

const imageErrorResponse = (res: Response, err: ImageError) =>
  fail(res, err.status, err.code, err.message, { errors: { images: err.message } });

/** Checks the uploaded files. Responds and returns null when they aren't acceptable. */
const checkFiles = async (req: Request, res: Response): Promise<CheckedImage[] | null> => {
  try {
    return await validateImageFiles(uploadedImages(req));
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

const duplicateSku = (res: Response) => {
  const message = 'Another product already uses this SKU';
  return fail(res, 409, 'DUPLICATE_SKU', message, { errors: { sku: message } });
};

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

/** The uploaded bytes of each newly stored photo, by its URL: photo hashes are made from the original, not the resized copy. */
const originalsOf = (files: CheckedImage[], stored: { secure_url: string }[]) =>
  new Map(stored.map((image, i) => [image.secure_url, files[i]?.buffer]).filter((e): e is [string, Buffer] => Boolean(e[1])));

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

/**
 * Listing moderation (docs/LISTING_MODERATION.md): the report, audit entry and notification, once the product is saved.
 * A failure here is logged; the product keeps the status it was saved with, so a held listing stays hidden.
 */
const afterModeration = async (pending: PendingModeration | null) => {
  if (!pending) return undefined;
  try {
    await recordModeration(pending);
  } catch (err) {
    console.error('[moderation] report not saved:', (err as Error).message);
  }
  return sellerSummary(pending.status, { status: pending.status, reasons: pending.reasons, feedback: '', updatedAt: new Date() });
};

const saved = (product: Doc, admin: boolean) => {
  const json = productJson(product);
  if (!admin) {
    delete json.costPrice;
    delete json.seoKeywords;
  }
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

const NO_SUCH_PAGE = 'There is no page at this address in the shop';

/** Sent empty: the value is removed. Not sent: it stays. */
const seoChanges = <T extends { seoTitle?: string | null; seoDescription?: string | null; seoImage?: string | null; canonicalPath?: string | null }>({
  seoTitle,
  seoDescription,
  seoImage,
  canonicalPath,
}: T) =>
  Object.fromEntries(
    Object.entries({ seoTitle, seoDescription, seoImage, canonicalPath })
      .filter(([, value]) => value !== undefined)
      .map(([field, value]) => [field, value || undefined]),
  );

/** The page a product is said to be a copy of must be one customers can open. */
const badCanonical = async (path: string | null | undefined) => Boolean(path) && !(await canonicalExists(String(path), await loadCategoryTree()));

// ---------- Create ----------

// POST /api/v1/products   (admin, or an approved seller: requireApprovedSeller runs first)
// JSON (sellers / admins with a photo link) or multipart/form-data with photos (admins).
export const createProduct = async (req: Request, res: Reply<SaveProductResponse>) => {
  const { id, role } = authUser(req);
  const admin = role === 'admin';
  const { product: data, imageLayout } = validated(req, createProductRequest).body;

  const files = await checkFiles(req, res);
  if (!files) return;

  const errors: ValidationErrors = {};
  if (await hiddenCategory(data.category, admin)) errors.category = NOT_IN_LIST;
  const brand = await resolveProductBrand(data, admin);
  if (brand.error !== undefined) errors.brand = brand.error;
  if (await badCanonical(data.canonicalPath)) errors.canonicalPath = NO_SUCH_PAGE;

  // Photos: uploaded files (in layout order) or a photo link.
  let layout: ImageLayoutEntry[] = defaultImageLayout([], files.length);
  if (files.length && imageLayout !== undefined) {
    const parsed = parseImageLayout(imageLayout, { existingIds: [], fileCount: files.length, max: uploadConfig().maxImages });
    if ('error' in parsed) errors.images = parsed.error;
    else layout = parsed.layout;
  }
  const status = data.status ?? 'active';
  if (!files.length && !data.image && status !== 'draft') {
    errors.images = 'Add at least one product photo, or save the product as a draft';
  }
  if (Object.keys(errors).length) return validationError(res, errors);
  if (await skuTaken(data.sku)) return duplicateSku(res);

  const upload = await storeImages(res, files);
  if (!upload) return;

  const { image, sku, oldPrice, costPrice, brand: _name, brandId: _id, priceExplanation, ...fields } = data as typeof data & { priceExplanation?: string };
  const images = files.length
    ? reorderProductImages([], upload.images, layout).images
    : image
      ? [{ public_id: '', secure_url: image, provider: 'external' as const, isPrimary: true, order: 0 }]
      : [];

  let product: Doc;
  let pending: PendingModeration | null = null;
  try {
    product = new Product({
      ...fields,
      ...seoChanges(fields),
      ...(brand.error === undefined && brand.set),
      ...(sku && { sku }),
      ...(oldPrice != null && { oldPrice }),
      ...(costPrice != null && { costPrice }),
      images,
      ...(role === 'seller' && { seller: id }),
      isActive: true,
    });
    // A seller's listing is checked before it is saved: it is saved already with its moderation status, so it is
    // never visible before the check (docs/LISTING_MODERATION.md).
    pending = await moderateBeforeSave(product, { actorRole: role, actorId: id, priceExplanation: priceExplanation ?? '' });
    await product.save();
  } catch (err) {
    // Nothing points to the new photos: remove them so no orphan files are left behind.
    await cleanupUploadedImages(upload.images, { checkReferences: false });
    if (isDuplicateKey(err, 'sku')) return duplicateSku(res);
    throw err;
  }

  // Semantic search: its embedding is made in the background within seconds (docs/SEMANTIC_SEARCH.md).
  kickEmbeddingWorker();
  invalidatePriceStats(product.categoryId as Id | null);
  // Copied-photo detection (docs/COPIED_PHOTOS.md): the photos are fingerprinted before moderation looks at them.
  await indexProductPhotos(product, originalsOf(files, upload.images));
  audit(req, { action: 'product.created', category: 'business', description: `Product created: ${String(product.title)}`, resourceType: 'product', resourceId: product._id, metadata: { title: String(product.title), status: String(product.status), byRole: role } });
  const moderation = await afterModeration(pending);
  const json = saved(product, admin);
  res.status(201).json({
    success: true,
    message: moderation && moderation.status !== 'approved' ? `Product saved. ${moderation.message}` : 'Product created successfully',
    data: { product: json },
    product: json,
    ...storageNote(upload.fallback),
    ...(moderation && { moderation }),
  });
};

// ---------- Update ----------

// Loads a product the current user may change: any product for admins, own products for sellers.
// Someone else's product looks "not found" to a seller, so they can't learn which ids exist.
const loadEditable = async (req: Request, productId: string) => {
  const { id, role } = authUser(req);
  const query = Product.findOne({ _id: productId, ...(role === 'seller' && { seller: id }) });
  return role === 'admin' ? query.select('+costPrice') : query;
};

const offSale = (status: unknown) => status === 'draft' || status === 'archived';

/** Tells a seller what an admin did to their product. Their own changes are no news to them. */
const reportToSeller = async (req: Request, product: Doc, change: ProductChange) => {
  if (authUser(req).role !== 'admin' || !product.seller) return;
  await tell(product.seller, `product:${product._id}:${change}:${Date.now()}`, productNotice({ id: String(product._id), title: String(product.title) }, change));
};

// PUT /api/v1/products/:id
// Photos: "imageLayout" lists the photos to keep and the new files, in order (see utils/productImages.ts).
// Without it, existing photos stay as they are and new files are added at the end.
export const updateProduct = async (req: Request, res: Reply<SaveProductResponse>) => {
  const { params, body } = validated(req, updateProductRequest);
  const product = await loadEditable(req, params.id);
  if (!product) return notFound(res);

  const { role } = authUser(req);
  const admin = role === 'admin';
  const { product: data, imageLayout, formPrices } = body;

  const files = await checkFiles(req, res);
  if (!files) return;

  const errors: ValidationErrors = {};
  if (await hiddenCategory(data.category, admin, product.category)) errors.category = NOT_IN_LIST;
  const brand = await resolveProductBrand(data, admin, product);
  if (brand.error !== undefined) errors.brand = brand.error;
  // Its own page is what it has anyway.
  if (data.canonicalPath === `/product/${product.slug}`) data.canonicalPath = null;
  if (data.canonicalPath !== product.canonicalPath && (await badCanonical(data.canonicalPath))) errors.canonicalPath = NO_SUCH_PAGE;
  if (formPrices) Object.assign(data, editedPrices(formPrices, { price: Number(product.price), oldPrice: product.oldPrice as number | undefined }));
  // Again, now with the saved price in place of the one that wasn't sent.
  const regular = data.oldPrice === undefined ? (product.oldPrice as number | undefined) : data.oldPrice;
  const priceError = priceRuleError(data.price ?? product.price, regular, Boolean(formPrices));
  if (priceError) errors[formPrices ? 'discountPrice' : 'oldPrice'] = priceError;
  // The photo an admin uploaded for it may stay; another product's can't be taken over.
  if (data.image?.startsWith(LOCAL_URL_PREFIX) && data.image !== product.image) errors.image = 'Enter an image link starting with https://';

  // The new photo list.
  const existing = existingImages(product);
  const { maxImages } = uploadConfig();
  let layout: ImageLayoutEntry[] | null = null;
  let linkImage: StoredImage | null = null;
  if (imageLayout !== undefined) {
    const parsed = parseImageLayout(imageLayout, { existingIds: existing.map((i) => i.id), fileCount: files.length, max: maxImages });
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
  const { image: _image, sku, oldPrice, costPrice, brand: _name, brandId: _id, priceExplanation, ...fields } = data as typeof data & { priceExplanation?: string };
  // The saved price, for the price history and the odd-price check (docs/PRICE_ANOMALY.md).
  const previousPrice = Number(product.price);
  let removed: StoredImage[] = [];
  const wasOffSale = offSale(product.status);
  const couldBeBought = canBeBought(product);
  product.set({ ...fields, ...seoChanges(fields) });
  if (brand.error === undefined) product.set(brand.set);
  // Sent empty: the value is removed. Not sent: it stays.
  if (sku !== undefined) product.set('sku', sku || undefined);
  if (oldPrice !== undefined) product.set('oldPrice', oldPrice ?? undefined);
  if (costPrice !== undefined) product.set('costPrice', costPrice ?? undefined);
  if (layout) {
    const next = reorderProductImages(existing, upload.images, layout);
    product.set('images', next.images);
    removed = next.removed;
  } else if (linkImage) {
    product.set('images', [{ ...linkImage, isPrimary: true, order: 0 }]);
    removed = existing;
  }
  // The form always sends the photos: only other ones are a change.
  const changed = Boolean(upload.images.length || removed.length) || product.directModifiedPaths().some((path) => !path.startsWith('images'));
  // Which fields, not their values (prices and stock are in the product's own history).
  const changedFields = [...new Set(product.directModifiedPaths().map((path) => path.split('.')[0]))].slice(0, 15);

  let pending: PendingModeration | null = null;
  try {
    // A seller's change to what the listing says or shows is checked again before it is saved; stock, availability
    // and the like aren't (docs/LISTING_MODERATION.md).
    pending = await moderateBeforeSave(product, { actorRole: role, actorId: authUser(req).id, previousPrice, priceExplanation: priceExplanation ?? '' });
    await product.save();
  } catch (err) {
    await cleanupUploadedImages(upload.images, { checkReferences: false });
    if (isDuplicateKey(err, 'sku')) return duplicateSku(res);
    if ((err as Error)?.name === 'VersionError') {
      return fail(res, 409, 'EDIT_CONFLICT', 'Someone else saved this product a moment ago. Reload the page to see their changes, then try again.');
    }
    throw err;
  }
  // Price history, and fresh price statistics for the category (docs/PRICE_ANOMALY.md).
  if (Number(product.price) !== previousPrice) {
    await recordPriceChange({ productId: product._id, sellerId: (product.seller as Id) ?? null, categoryId: product.categoryId as Id | null, previousPrice, newPrice: Number(product.price), changedBy: role === 'admin' ? 'admin' : 'seller' });
  }
  // From sold out (or off sale) to available: the customers who asked are emailed, in the background.
  if (!couldBeBought && canBeBought(product)) void announceRestock([product._id]);
  // Low, sold out or cheaper since this change: the seller and the customers who saved it are told.
  void productsChanged([product._id]);
  // A new name, description, category... : its semantic-search embedding is made again (models/Product.js pre save).
  kickEmbeddingWorker();
  const isOffSale = offSale(product.status);
  if (changed) {
    audit(req, {
      action: 'product.updated',
      category: 'business',
      description: `Product updated: ${String(product.title)}`,
      resourceType: 'product',
      resourceId: product._id,
      metadata: { title: String(product.title), fields: changedFields, status: String(product.status), byRole: role },
    });
  }
  if (changed) await reportToSeller(req, product, isOffSale === wasOffSale ? 'updated' : isOffSale ? 'off_sale' : 'on_sale');

  // 4. Saved: now remove the photos the product no longer uses (unless something else shows them).
  const cleanup = removed.length ? await cleanupUploadedImages(removed, { productId: product._id }) : null;

  // Its category, tags or price may have changed: Similar Products and companions are worked out again.
  clearRecommendationCache();
  // Copied-photo detection (docs/COPIED_PHOTOS.md): new photos are fingerprinted, removed ones forgotten.
  if (upload.images.length || removed.length || linkImage) await indexProductPhotos(product, originalsOf(files, upload.images));
  const moderation = await afterModeration(pending);
  const json = saved(product, admin);
  res.json({
    success: true,
    message: moderation && moderation.status !== 'approved' ? `Product saved. ${moderation.message}` : 'Product updated successfully',
    data: { product: json },
    product: json,
    ...storageNote(upload.fallback),
    ...(cleanup?.failed && { cleanup: { failed: cleanup.failed } }),
    ...(moderation && { moderation }),
  });
};

// DELETE /api/v1/products/:id   (past orders keep their own copy of the product's details)
export const deleteProduct = async (req: Request, res: Reply<ApiMessage>) => {
  const product = await loadEditable(req, validated(req, productRequest).params.id);
  if (!product) return notFound(res);
  const images = existingImages(product);
  await product.deleteOne();
  audit(req, { action: 'product.deleted', category: 'business', status: 'WARNING', severity: 'low', description: `Product deleted: ${String(product.title)}`, resourceType: 'product', resourceId: product._id, metadata: { title: String(product.title), byRole: authUser(req).role } });
  clearRecommendationCache();
  await Promise.all([forgetProduct(product._id), forgetInCarts(product._id), forgetStockNotifications(product._id), forgetProductPhotos(product._id), forgetPriceAnomaly(product._id)]);
  invalidatePriceStats(product.categoryId as Id | null);
  await reportToSeller(req, product, 'deleted');
  // Photos an order still shows are kept, so order history keeps its pictures.
  await cleanupUploadedImages(images, { productId: product._id });
  res.json({ success: true, message: 'Product deleted' });
};
