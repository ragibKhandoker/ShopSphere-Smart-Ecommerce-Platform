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
import { uploadConfig } from '../config/uploadConfig.ts';
import { uploadedImages } from '../middleware/uploadMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import Banner from '../models/Banner.js';
import Category, { MAX_CATEGORY_LEVELS } from '../models/Category.js';
import Product, { LISTED } from '../models/Product.js';
import User from '../models/User.js';
import {
  countListedProducts,
  countProducts,
  isInsideItself,
  loadCategoryTree,
  subtree,
  subtreeHeight,
  sumCounts,
  visibleSubtree,
  type CategoryNode,
  type CategoryTree,
} from '../services/categoryTree.ts';
import { ImageError, cleanupUploadedImages, uploadImage, validateImageFiles, type StoredImage } from '../services/imageStorage.ts';
import { promoCodesFor } from '../services/promoCodes.ts';
import { listProductPage, productFacets, productFilter, productOrder } from '../services/productListing.ts';
import { markEmbeddingsStale } from '../services/semanticSearch/embeddingJobs.ts';

/** A category's name and place are in its products' embedded text (docs/SEMANTIC_SEARCH.md). Never fails the change. */
const reembed = (filter: Record<string, unknown>) =>
  void markEmbeddingsStale(filter).catch((err: Error) => console.error('[semantic] products not queued:', err.message));
import { fail, type BeforeJson, type Reply } from '../utils/apiResponse.ts';
import {
  categoryBySlugRequest,
  categoryProductsBySlugRequest,
  categoryProductsRequest,
  categoryRequest,
  categoryStatusRequest,
  createCategoryRequest,
  deleteCategoryRequest,
  slugFromName,
  updateCategoryRequest,
} from '../validators/categoryValidator.ts';
import type { ProductFilterQuery } from '../validators/productValidator.ts';

// Categories. Everyone can read the active ones; only admins change them (the routes check the
// role). Admins see the hidden ones too, through /api/v1/admin/categories.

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
const findVisible = async (res: Response, named: { id: string } | { slug: string }, loaded?: CategoryTree) => {
  const tree = loaded ?? (await loadCategoryTree());
  const node = 'id' in named ? tree.byId.get(named.id) : tree.bySlug.get(named.slug);
  if (!node?.visible) {
    notFound(res);
    return null;
  }
  return node;
};

// GET /api/v1/categories   A flat list, parents before their children.
export const getCategories = async (_req: Request, res: Reply<CategoryListResponse>) => {
  const [tree, counts] = await Promise.all([loadCategoryTree(), countListedProducts()]);
  res.json(tree.all.filter((n) => n.visible).map((n) => publicCategory(n, counts)));
};

// GET /api/v1/categories/tree   The same, nested: each category has `children`.
export const getCategoryTree = async (_req: Request, res: Reply<CategoryTreeResponse>) => {
  const [tree, counts] = await Promise.all([loadCategoryTree(), countListedProducts()]);
  res.json({ success: true, categories: publicTree(tree.roots, counts) });
};

// Everything the category page's header needs.
const sendCategory = async (res: Reply<CategoryDetailsResponse>, named: { id: string } | { slug: string }) => {
  const node = await findVisible(res, named);
  if (!node) return;
  const counts = await countListedProducts();
  res.json({
    success: true,
    category: { ...publicCategory(node, counts), seoTitle: node.seoTitle, seoDescription: node.seoDescription },
    breadcrumbs: [...node.ancestors, node].map((c) => ({ id: c.id, name: c.name, slug: c.slug, path: c.path })),
    children: visibleChildren(node).map((c) => publicCategory(c, counts)),
  });
};

// GET /api/v1/categories/:id and /api/v1/categories/slug/:slug
export const getCategory = (req: Request, res: Reply<CategoryDetailsResponse>) => sendCategory(res, validated(req, categoryRequest).params);
export const getCategoryBySlug = (req: Request, res: Reply<CategoryDetailsResponse>) =>
  sendCategory(res, validated(req, categoryBySlugRequest).params);

// GET /api/v1/categories/:id/children
export const getCategoryChildren = async (req: Request, res: Reply<CategoryChildrenResponse>) => {
  const node = await findVisible(res, validated(req, categoryRequest).params);
  if (!node) return;
  const counts = await countListedProducts();
  res.json({ success: true, categories: visibleChildren(node).map((c) => publicCategory(c, counts)) });
};

// GET /api/v1/categories/:id/products and /api/v1/categories/slug/:slug/products
// Query: the filters and sorting of GET /api/v1/products, page, limit
// Includes the products of every visible sub-category. `facets` is what the filter panel shows.
const sendProducts = async (
  res: Reply<CategoryProductsResponse>,
  named: { id: string } | { slug: string },
  query: ProductFilterQuery,
) => {
  const tree = await loadCategoryTree();
  const node = await findVisible(res, named, tree);
  if (!node) return;
  const base = { ...LISTED, categoryId: { $in: visibleSubtree(node).map((c) => c._id) } };
  const [result, facets] = await Promise.all([
    listProductPage(productFilter(base, query, tree), productOrder(query, { sold: -1 }), query),
    productFacets(base, query, tree, node),
  ]);
  res.json({ success: true, ...result, facets });
};

export const getCategoryProducts = (req: Request, res: Reply<CategoryProductsResponse>) => {
  const { params, query } = validated(req, categoryProductsRequest);
  return sendProducts(res, params, query);
};
export const getCategoryProductsBySlug = (req: Request, res: Reply<CategoryProductsResponse>) => {
  const { params, query } = validated(req, categoryProductsBySlugRequest);
  return sendProducts(res, params, query);
};

// ---------- Reading (admin) ----------

// GET /api/v1/admin/categories   Hidden ones too, parents before their children.
export const listAdminCategories = async (_req: Request, res: Reply<AdminCategoryListResponse>) => {
  const [tree, counts] = await Promise.all([loadCategoryTree(), countProducts({})]);
  res.json({ success: true, categories: tree.all.map((n) => adminCategory(n, counts)), maxLevels: MAX_CATEGORY_LEVELS });
};

// GET /api/v1/admin/categories/:id
export const getAdminCategory = async (req: Request, res: Reply<AdminCategoryResponse>) => {
  const { id } = validated(req, categoryRequest).params;
  const [tree, counts] = await Promise.all([loadCategoryTree(), countProducts({})]);
  const node = tree.byId.get(id);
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

/**
 * Puts a category below another one. Two admins can each make a move that is fine by itself but together puts two
 * categories inside each other: whoever is saved last sees that here and takes the move back. False: it was.
 */
const moveBelow = async (node: CategoryNode, parentId: string | null) => {
  await Category.updateOne({ _id: node._id }, { $set: { parentId } });
  if (!(await isInsideItself(node.id))) return true;
  await Category.updateOne({ _id: node._id, parentId }, { $set: { parentId: node.parentId } });
  return false;
};

/** The slug of a category is also kept by what opens it: banners, and shops as their main category. '' : none. */
const replaceSlug = (from: string, to: string) =>
  Promise.all([
    Banner.updateMany({ category: from }, { $set: { category: to } }),
    User.updateMany({ 'seller.category': from }, { $set: { 'seller.category': to } }, { timestamps: false }),
  ]);

/** Checks and stores the uploaded picture, if any. Answers and returns null when that fails. */
const storePicture = async (req: Request, res: Response): Promise<{ image?: StoredImage; warning?: string } | null> => {
  const cfg = { ...uploadConfig(), maxImages: 1, cloudinaryFolder: 'categories' };
  try {
    const [file] = await validateImageFiles(uploadedImages(req), cfg);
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

// POST /api/v1/categories   (admin)   JSON, or multipart/form-data with the picture in "images".
export const createCategory = async (req: Request, res: Reply<SaveCategoryResponse>) => {
  const { body: data } = validated(req, createCategoryRequest);

  const tree = await loadCategoryTree();
  const parentId = data.parentId ?? null;
  const badParent = parentError(tree, parentId);
  if (badParent) return fieldError(res, 400, 'INVALID_PARENT', 'parentId', badParent);
  if (nameTaken(tree, data.name, parentId)) return nameTakenError(res);
  if (data.slug && tree.bySlug.has(data.slug)) return slugTaken(res);

  const stored = await storePicture(req, res);
  if (!stored) return;

  let id: string;
  try {
    const category = await Category.create({
      ...data,
      parentId,
      slug: data.slug || freeSlug(tree, data.name, parentId),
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

// PUT /api/v1/categories/:id   (admin)   Only the fields sent are changed. image: '' removes the picture.
export const updateCategory = async (req: Request, res: Reply<SaveCategoryResponse>) => {
  const { params, body: data } = validated(req, updateCategoryRequest);

  const tree = await loadCategoryTree();
  const node = tree.byId.get(params.id);
  if (!node) return notFound(res);

  const parentId = data.parentId !== undefined ? data.parentId : node.parentId;
  const moves = parentId !== node.parentId || (node.detached && data.parentId !== undefined);
  if (moves) {
    const badParent = parentError(tree, parentId, node);
    if (badParent) return fieldError(res, 400, 'INVALID_PARENT', 'parentId', badParent);
  }
  const name = data.name ?? node.name;
  if ((name !== node.name || parentId !== node.parentId) && nameTaken(tree, name, parentId, node.id)) return nameTakenError(res);
  // The slug changes only when a new one is typed: renaming a category keeps its links working.
  const { slug: newSlug, image: link, parentId: _place, ...fields } = data;
  const slug = newSlug || node.slug;
  if (slug !== node.slug && tree.bySlug.has(slug)) return slugTaken(res);

  const stored = await storePicture(req, res);
  if (!stored) return;

  const set: Record<string, unknown> = { ...fields, slug };
  const unset: Record<string, 1> = {};
  if (stored.image) Object.assign(set, pictureFields(stored.image));
  else if (link !== undefined && link !== node.image) {
    set.image = link;
    unset.imageFile = 1;
  }

  const dropPicture = async () => {
    if (stored.image) await cleanupUploadedImages([stored.image], { checkReferences: false });
  };
  if (moves && !(await moveBelow(node, parentId))) {
    await dropPicture();
    return fieldError(res, 409, 'INVALID_PARENT', 'parentId', 'The categories were just changed by someone else, so this move isn’t possible any more. Reload the page and try again.');
  }

  try {
    const result = await Category.updateOne(
      { _id: node._id },
      { $set: set, ...(Object.keys(unset).length && { $unset: unset }) },
      { runValidators: true },
    );
    if (!result.matchedCount) {
      await dropPicture();
      return notFound(res);
    }
  } catch (err) {
    await dropPicture();
    if (moves) await Category.updateOne({ _id: node._id, parentId }, { $set: { parentId: node.parentId } });
    if (isDuplicateKey(err)) return slugTaken(res);
    throw err;
  }

  // Renamed or moved: its products, and those of its sub-categories, are described by the new path.
  if (name !== node.name || parentId !== node.parentId) reembed({ categoryId: { $in: subtree(node).map((c) => c._id) } });
  // Products, banners and shops also carry the slug: rename it there too.
  if (slug !== node.slug) {
    await Promise.all([
      Product.updateMany({ categoryId: node._id }, { $set: { category: slug } }, { timestamps: false }),
      replaceSlug(node.slug, slug),
    ]);
  }
  // Saved: the old picture is no longer used.
  if (node.imageFile && ('imageFile' in set || 'imageFile' in unset)) {
    await cleanupUploadedImages([{ ...node.imageFile, secure_url: node.image }]);
  }
  await sendSaved(res, 200, node.id, 'Category updated', stored.warning ? { storage: { warning: stored.warning } } : {});
};

// PATCH /api/v1/categories/:id/status   (admin)   body: { isActive }
export const updateCategoryStatus = async (req: Request, res: Reply<SaveCategoryResponse>) => {
  const { params, body } = validated(req, categoryStatusRequest);
  const { isActive } = body;
  const result = await Category.updateOne({ _id: params.id }, { $set: { isActive } });
  if (!result.matchedCount) return notFound(res);
  await sendSaved(res, 200, params.id, isActive ? 'Category activated' : 'Category deactivated');
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// DELETE /api/v1/categories/:id?moveProductsTo=<category id>   (admin)
// Refused while the category has sub-categories, products that aren't being moved elsewhere, or a promo code.
export const deleteCategory = async (req: Request, res: Reply<DeleteCategoryResponse>) => {
  const { params, query } = validated(req, deleteCategoryRequest);
  const tree = await loadCategoryTree();
  const node = tree.byId.get(params.id);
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

  // Nobody but the admin can say what such a code should be for from now on.
  const codes = await promoCodesFor(node._id);
  if (codes.length) {
    return fail(
      res,
      409,
      'CATEGORY_HAS_PROMO_CODES',
      `“${node.name}” is used by ${codes.length === 1 ? 'the promo code' : 'the promo codes'} ${codes.join(', ')}. Choose something else for ${codes.length === 1 ? 'it, or switch it' : 'them, or switch them'} off, then delete the category.`,
    );
  }

  let target: CategoryNode | undefined;
  if (query.moveProductsTo !== undefined) {
    target = tree.byId.get(query.moveProductsTo);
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
    if (moved) reembed({ categoryId: target._id });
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

  // Banners that opened this category now open the products' new category, or the deals page; its shops move along.
  await replaceSlug(node.slug, target?.slug ?? '');
  if (node.imageFile) await cleanupUploadedImages([{ ...node.imageFile, secure_url: node.image }]);

  res.json({
    success: true,
    message: moved ? `Category deleted. ${plural(moved, 'product was', 'products were')} moved to “${target!.name}”.` : 'Category deleted',
    movedProducts: moved,
  });
};
