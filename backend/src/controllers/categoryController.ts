import type {
  AdminCategory,
  AdminCategoryListResponse,
  AdminCategoryResponse,
  ApiErrorCode,
  Category as PublicCategory,
  CategoryChildrenResponse,
  CategoryDetailsResponse,
  CategoryListResponse,
  CategoryNode as PublicCategoryNode,
  CategoryProductsResponse,
  CategoryTreeResponse,
  DeleteCategoryResponse,
  SaveCategoryResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { uploadConfig } from '../config/uploadConfig.ts';
import { uploadedImages } from '../middleware/uploadMiddleware.ts';
import Banner from '../models/Banner.js';
import Category, { MAX_CATEGORY_LEVELS } from '../models/Category.js';
import Product, { LISTED } from '../models/Product.js';
import {
  countListedProducts,
  countProducts,
  loadCategoryTree,
  subtree,
  subtreeHeight,
  sumCounts,
  visibleSubtree,
  type CategoryNode,
  type CategoryTree,
} from '../services/categoryTree.ts';
import { ImageError, cleanupUploadedImages, uploadImage, validateImageFiles, type StoredImage } from '../services/imageStorage.ts';
import { listProductPage, parseProductFilters, parseSort, productFacets } from '../services/productListing.ts';
import { fail, validationError, type BeforeJson, type Reply } from '../utils/apiResponse.ts';
import { slugFromName, validateCategory } from '../validators/categoryValidator.ts';

// Categories. Everyone can read the active ones; only admins change them (the routes check the
// role). Admins see the hidden ones too, through /api/admin/categories.

type Counts = Map<string, number>;

const fieldError = (res: Response, status: number, code: ApiErrorCode, field: string, message: string) =>
  fail(res, status, code, message, { errors: { [field]: message } });

const notFound = (res: Response) => fail(res, 404, 'CATEGORY_NOT_FOUND', 'Category not found');

// ---------- Response shapes ----------

/** What customers see. productCount includes the sub-categories' products. */
const publicCategory = (node: CategoryNode, counts: Counts): PublicCategory => ({
  id: node.id,
  name: node.name,
  slug: node.slug,
  path: node.path,
  description: node.description,
  image: node.image,
  parentId: node.parentId,
  level: node.level,
  displayOrder: node.displayOrder,
  isActive: node.isActive,
  productCount: sumCounts(visibleSubtree(node), counts),
});

const visibleChildren = (node: CategoryNode) => node.children.filter((c) => c.visible);

const publicTree = (nodes: CategoryNode[], counts: Counts): PublicCategoryNode[] =>
  nodes
    .filter((n) => n.visible)
    .map((n) => ({ ...publicCategory(n, counts), children: publicTree(n.children, counts) }));

/** The admin list and form: every field, and the products in any status. */
const adminCategory = (node: CategoryNode, counts: Counts): BeforeJson<AdminCategory> => ({
  id: node.id,
  name: node.name,
  slug: node.slug,
  path: node.path,
  description: node.description,
  image: node.image,
  parentId: node.parentId,
  parentName: node.ancestors.at(-1)?.name ?? null,
  level: node.level,
  displayOrder: node.displayOrder,
  isActive: node.isActive,
  visible: node.visible,
  seoTitle: node.seoTitle,
  seoDescription: node.seoDescription,
  childCount: node.children.length,
  productCount: counts.get(node.id) ?? 0,
  totalProductCount: sumCounts(subtree(node), counts),
  createdAt: node.createdAt,
  updatedAt: node.updatedAt,
});

// ---------- Reading (public) ----------

/** The category named in the URL by :id or :slug, when customers may see it. Answers and returns null otherwise. */
const findVisible = async (req: Request, res: Response) => {
  const { id, slug } = req.params;
  if (id !== undefined && !mongoose.isValidObjectId(id)) {
    fail(res, 400, 'INVALID_CATEGORY_ID', 'Invalid category id');
    return null;
  }
  const tree = await loadCategoryTree();
  const node = id !== undefined ? tree.byId.get(String(id).toLowerCase()) : tree.bySlug.get(String(slug).toLowerCase());
  if (!node?.visible) {
    notFound(res);
    return null;
  }
  return node;
};

// GET /api/categories   A flat list, parents before their children.
export const getCategories = async (_req: Request, res: Reply<CategoryListResponse>) => {
  const [tree, counts] = await Promise.all([loadCategoryTree(), countListedProducts()]);
  res.json(tree.all.filter((n) => n.visible).map((n) => publicCategory(n, counts)));
};

// GET /api/categories/tree   The same, nested: each category has `children`.
export const getCategoryTree = async (_req: Request, res: Reply<CategoryTreeResponse>) => {
  const [tree, counts] = await Promise.all([loadCategoryTree(), countListedProducts()]);
  res.json({ success: true, categories: publicTree(tree.roots, counts) });
};

// GET /api/categories/:id and /api/categories/slug/:slug   Everything the category page's header needs.
export const getCategory = async (req: Request, res: Reply<CategoryDetailsResponse>) => {
  const node = await findVisible(req, res);
  if (!node) return;
  const counts = await countListedProducts();
  res.json({
    success: true,
    category: { ...publicCategory(node, counts), seoTitle: node.seoTitle, seoDescription: node.seoDescription },
    breadcrumbs: [...node.ancestors, node].map((c) => ({ id: c.id, name: c.name, slug: c.slug, path: c.path })),
    children: visibleChildren(node).map((c) => publicCategory(c, counts)),
  });
};

// GET /api/categories/:id/children
export const getCategoryChildren = async (req: Request, res: Reply<CategoryChildrenResponse>) => {
  const node = await findVisible(req, res);
  if (!node) return;
  const counts = await countListedProducts();
  res.json({ success: true, categories: visibleChildren(node).map((c) => publicCategory(c, counts)) });
};

// GET /api/categories/:id/products and /api/categories/slug/:slug/products
// Query: page, limit, minPrice, maxPrice, brand, rating, inStock, sortBy, sortOrder
// Includes the products of every visible sub-category. `facets` describes the whole category,
// whatever the filters, so the filter panel doesn't lose options as it is used.
export const getCategoryProducts = async (req: Request, res: Reply<CategoryProductsResponse>) => {
  const { filter, error: filterError } = parseProductFilters(req.query);
  const { sort, error: sortError } = parseSort(req.query);
  if (filterError || sortError) return fail(res, 400, 'INVALID_QUERY', (filterError ?? sortError)!);

  const node = await findVisible(req, res);
  if (!node) return;
  const ids = visibleSubtree(node).map((c) => c._id);
  const [result, facets] = await Promise.all([
    listProductPage({ ...LISTED, ...filter, categoryId: { $in: ids } }, sort ?? { sold: -1 }, req.query, 24),
    productFacets(ids, LISTED),
  ]);
  res.json({ success: true, ...result, facets });
};

// ---------- Reading (admin) ----------

// GET /api/admin/categories   Hidden ones too, parents before their children.
export const listAdminCategories = async (_req: Request, res: Reply<AdminCategoryListResponse>) => {
  const [tree, counts] = await Promise.all([loadCategoryTree(), countProducts({})]);
  res.json({ success: true, categories: tree.all.map((n) => adminCategory(n, counts)), maxLevels: MAX_CATEGORY_LEVELS });
};

// GET /api/admin/categories/:id
export const getAdminCategory = async (req: Request, res: Reply<AdminCategoryResponse>) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 400, 'INVALID_CATEGORY_ID', 'Invalid category id');
  const [tree, counts] = await Promise.all([loadCategoryTree(), countProducts({})]);
  const node = tree.byId.get(String(req.params.id).toLowerCase());
  if (!node) return notFound(res);
  res.json({ success: true, category: adminCategory(node, counts) });
};

/** The answer after a change: the category as the admin list shows it. */
const sendSaved = async (
  res: Reply<SaveCategoryResponse>,
  status: number,
  id: string,
  message: string,
  extra: Pick<SaveCategoryResponse, 'storage'> = {},
) => {
  const [tree, counts] = await Promise.all([loadCategoryTree(), countProducts({})]);
  const node = tree.byId.get(id);
  if (!node) return notFound(res); // deleted by someone else a moment ago
  res.status(status).json({ success: true, message, category: adminCategory(node, counts), ...extra });
};

// ---------- Changing (admin) ----------

/** The form sends its fields as JSON in "data" next to the picture; plain JSON works too. */
const readBody = (req: Request): Record<string, unknown> | null => {
  const raw = (req.body ?? {}) as Record<string, unknown>;
  if (typeof raw.data !== 'string') return raw;
  try {
    const parsed = JSON.parse(raw.data) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** Why `parentId` can't be the parent of `node` (undefined: a new category), or ''. */
const parentError = (tree: CategoryTree, parentId: string | null, node?: CategoryNode) => {
  if (!parentId) return '';
  const parent = tree.byId.get(parentId);
  if (!parent) return 'The chosen parent category no longer exists';
  if (node && parent.id === node.id) return 'A category can’t be its own parent';
  if (node && parent.ancestors.some((a) => a.id === node.id)) return `“${parent.name}” is inside “${node.name}”, so it can’t be its parent`;
  if (parent.level + (node ? subtreeHeight(node) : 1) > MAX_CATEGORY_LEVELS) {
    return `Categories can be at most ${MAX_CATEGORY_LEVELS} levels deep. Choose a parent closer to the top.`;
  }
  return '';
};

/** Two categories side by side with the same name would look identical to customers. */
const nameTaken = (tree: CategoryTree, name: string, parentId: string | null, exceptId?: string) =>
  tree.all.some((c) => c.id !== exceptId && c.parentId === parentId && c.name.toLowerCase() === name.toLowerCase());

/** A free slug from the name: "accessories", else "fashion-accessories", else "accessories-2"... */
const freeSlug = (tree: CategoryTree, name: string, parentId: string | null) => {
  const base = slugFromName(name);
  const parent = parentId ? tree.byId.get(parentId) : undefined;
  const options = [base, ...(parent ? [`${parent.slug}-${base}`.slice(0, 80).replace(/-+$/, '')] : [])];
  const free = options.find((s) => !tree.bySlug.has(s));
  if (free) return free;
  let n = 2;
  while (tree.bySlug.has(`${base.slice(0, 74)}-${n}`)) n += 1;
  return `${base.slice(0, 74)}-${n}`;
};

const slugTaken = (res: Response) => fieldError(res, 409, 'DUPLICATE_SLUG', 'slug', 'Another category already uses this slug');
const nameTakenError = (res: Response) =>
  fieldError(res, 409, 'DUPLICATE_NAME', 'name', 'There is already a category with this name in the same place');
const isDuplicateKey = (err: unknown) => (err as { code?: number })?.code === 11000;

/** Checks and stores the uploaded picture, if any. Answers and returns null when that fails. */
const storePicture = async (req: Request, res: Response): Promise<{ image?: StoredImage; warning?: string } | null> => {
  const cfg = { ...uploadConfig(), maxImages: 1, cloudinaryFolder: 'categories' };
  try {
    const [file] = validateImageFiles(uploadedImages(req), cfg);
    if (!file) return {};
    const { image, fallbackReason } = await uploadImage(file, cfg);
    return { image, ...(fallbackReason && { warning: 'Cloudinary was unavailable, so the picture was saved on the server instead.' }) };
  } catch (err) {
    if (!(err instanceof ImageError)) throw err;
    fieldError(res, err.status, err.code, 'image', err.message);
    return null;
  }
};

const pictureFields = ({ public_id, provider, secure_url }: StoredImage) => ({
  image: secure_url,
  imageFile: { public_id, provider: provider as 'cloudinary' | 'local' },
});

// POST /api/categories   (admin)   JSON, or multipart/form-data with the picture in "images".
export const createCategory = async (req: Request, res: Reply<SaveCategoryResponse>) => {
  const body = readBody(req);
  if (!body) return fail(res, 400, 'VALIDATION_ERROR', 'The category data could not be read');
  const { data, errors } = validateCategory(body);
  if (Object.keys(errors).length) return validationError(res, errors);

  const tree = await loadCategoryTree();
  const parentId = data.parentId ?? null;
  const badParent = parentError(tree, parentId);
  if (badParent) return fieldError(res, 400, 'INVALID_PARENT', 'parentId', badParent);
  if (nameTaken(tree, data.name!, parentId)) return nameTakenError(res);
  if (data.slug && tree.bySlug.has(data.slug)) return slugTaken(res);

  const stored = await storePicture(req, res);
  if (!stored) return;

  let id: string;
  try {
    const category = await Category.create({
      ...data,
      parentId,
      slug: data.slug || freeSlug(tree, data.name!, parentId),
      ...(stored.image && pictureFields(stored.image)),
    });
    id = String(category._id);
  } catch (err) {
    if (stored.image) await cleanupUploadedImages([stored.image], { checkReferences: false });
    if (isDuplicateKey(err)) return slugTaken(res);
    throw err;
  }
  await sendSaved(res, 201, id, 'Category created', stored.warning ? { storage: { warning: stored.warning } } : {});
};

// PUT /api/categories/:id   (admin)   Only the fields sent are changed. image: '' removes the picture.
export const updateCategory = async (req: Request, res: Reply<SaveCategoryResponse>) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 400, 'INVALID_CATEGORY_ID', 'Invalid category id');
  const body = readBody(req);
  if (!body) return fail(res, 400, 'VALIDATION_ERROR', 'The category data could not be read');
  const { data, errors } = validateCategory(body, { partial: true });
  if (Object.keys(errors).length) return validationError(res, errors);

  const tree = await loadCategoryTree();
  const node = tree.byId.get(String(req.params.id).toLowerCase());
  if (!node) return notFound(res);

  const parentId = data.parentId !== undefined ? data.parentId : node.parentId;
  if (parentId !== node.parentId) {
    const badParent = parentError(tree, parentId, node);
    if (badParent) return fieldError(res, 400, 'INVALID_PARENT', 'parentId', badParent);
  }
  const name = data.name ?? node.name;
  if ((name !== node.name || parentId !== node.parentId) && nameTaken(tree, name, parentId, node.id)) return nameTakenError(res);
  // The slug changes only when a new one is typed: renaming a category keeps its links working.
  const { slug: newSlug, image: link, ...fields } = data;
  const slug = newSlug || node.slug;
  if (slug !== node.slug && tree.bySlug.has(slug)) return slugTaken(res);

  const stored = await storePicture(req, res);
  if (!stored) return;

  const set: Record<string, unknown> = { ...fields, parentId, slug };
  const unset: Record<string, 1> = {};
  if (stored.image) Object.assign(set, pictureFields(stored.image));
  else if (link !== undefined && link !== node.image) {
    set.image = link;
    unset.imageFile = 1;
  }

  try {
    const result = await Category.updateOne(
      { _id: node._id },
      { $set: set, ...(Object.keys(unset).length && { $unset: unset }) },
      { runValidators: true },
    );
    if (!result.matchedCount) {
      if (stored.image) await cleanupUploadedImages([stored.image], { checkReferences: false });
      return notFound(res);
    }
  } catch (err) {
    if (stored.image) await cleanupUploadedImages([stored.image], { checkReferences: false });
    if (isDuplicateKey(err)) return slugTaken(res);
    throw err;
  }

  // Products and banners also carry the slug: rename it there too.
  if (slug !== node.slug) {
    await Promise.all([
      Product.updateMany({ categoryId: node._id }, { $set: { category: slug } }, { timestamps: false }),
      Banner.updateMany({ category: node.slug }, { $set: { category: slug } }),
    ]);
  }
  // Saved: the old picture is no longer used.
  if (node.imageFile && ('imageFile' in set || 'imageFile' in unset)) {
    await cleanupUploadedImages([{ ...node.imageFile, secure_url: node.image }]);
  }
  await sendSaved(res, 200, node.id, 'Category updated', stored.warning ? { storage: { warning: stored.warning } } : {});
};

// PATCH /api/categories/:id/status   (admin)   body: { isActive }
export const updateCategoryStatus = async (req: Request, res: Reply<SaveCategoryResponse>) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 400, 'INVALID_CATEGORY_ID', 'Invalid category id');
  const isActive: unknown = req.body?.isActive;
  if (typeof isActive !== 'boolean') return fieldError(res, 400, 'VALIDATION_ERROR', 'isActive', 'isActive must be true or false');
  const result = await Category.updateOne({ _id: req.params.id }, { $set: { isActive } });
  if (!result.matchedCount) return notFound(res);
  await sendSaved(res, 200, String(req.params.id).toLowerCase(), isActive ? 'Category activated' : 'Category deactivated');
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// DELETE /api/categories/:id?moveProductsTo=<category id>   (admin)
// Refused while the category has sub-categories, or products that aren't being moved elsewhere.
export const deleteCategory = async (req: Request, res: Reply<DeleteCategoryResponse>) => {
  if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 400, 'INVALID_CATEGORY_ID', 'Invalid category id');
  const tree = await loadCategoryTree();
  const node = tree.byId.get(String(req.params.id).toLowerCase());
  if (!node) return notFound(res);

  if (node.children.length) {
    return fail(
      res,
      409,
      'CATEGORY_HAS_CHILDREN',
      `“${node.name}” has ${plural(node.children.length, 'sub-category', 'sub-categories')} (${node.children.map((c) => c.name).join(', ')}). Delete them or move them to another parent first.`,
      { childCount: node.children.length },
    );
  }

  let target: CategoryNode | undefined;
  if (req.query.moveProductsTo !== undefined) {
    target = tree.byId.get(String(req.query.moveProductsTo).toLowerCase());
    if (!target || target.id === node.id) {
      return fieldError(res, 400, 'INVALID_TARGET', 'moveProductsTo', 'Choose another existing category to move the products to');
    }
  }
  const productCount = await Product.countDocuments({ categoryId: node._id });
  if (productCount && !target) {
    return fail(
      res,
      409,
      'CATEGORY_HAS_PRODUCTS',
      `“${node.name}” has ${plural(productCount, 'product', 'products')} (drafts and archived ones count too). Move them to another category first.`,
      { productCount },
    );
  }

  const original = await Category.findByIdAndDelete(node._id).lean();
  if (!original) return notFound(res);

  let moved = 0;
  if (target) {
    const result = await Product.updateMany(
      { categoryId: node._id },
      { $set: { categoryId: target._id, category: target.slug } },
      { timestamps: false },
    );
    moved = result.modifiedCount;
  }
  // Someone added a product or sub-category during the delete: put the category back, so
  // nothing is left pointing at a category that doesn't exist.
  const [lateProduct, lateChild] = await Promise.all([
    Product.exists({ categoryId: node._id }),
    Category.exists({ parentId: node._id }),
  ]);
  if (lateProduct || lateChild) {
    await Category.create(original);
    return fail(res, 409, 'CATEGORY_IN_USE', `“${node.name}” was just given a new product or sub-category, so it wasn’t deleted. Reload the list and try again.`);
  }

  // Banners that opened this category now open the products' new category, or the deals page.
  await Banner.updateMany({ category: node.slug }, { $set: { category: target?.slug ?? '' } });
  if (node.imageFile) await cleanupUploadedImages([{ ...node.imageFile, secure_url: node.image }]);

  res.json({
    success: true,
    message: moved ? `Category deleted. ${plural(moved, 'product was', 'products were')} moved to “${target!.name}”.` : 'Category deleted',
    movedProducts: moved,
  });
};
