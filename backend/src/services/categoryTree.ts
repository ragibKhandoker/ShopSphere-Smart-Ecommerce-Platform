import type mongoose from 'mongoose';
import Category from '../models/Category.js';
import Product, { LISTED } from '../models/Product.js';

// The category hierarchy. A store has tens of categories, so one query loads them all and the
// tree (paths, ancestors, what is visible) is worked out in memory: no query per level.

type Id = mongoose.Types.ObjectId;

export interface CategoryNode {
  _id: Id;
  id: string;
  name: string;
  slug: string;
  description: string;
  image: string;
  imageFile?: { public_id: string; provider: 'cloudinary' | 'local' };
  parentId: string | null;
  isActive: boolean;
  displayOrder: number;
  seoTitle: string;
  seoDescription: string;
  createdAt?: Date;
  updatedAt?: Date;
  /** 1 = main category. */
  level: number;
  /** URL path: "electronics/mobiles". */
  path: string;
  /** Main category first, the direct parent last. */
  ancestors: CategoryNode[];
  children: CategoryNode[];
  /** Active, and so is every category above it: customers can see it. */
  visible: boolean;
  /** Its parent was inside it, so it is shown as a main category until an admin gives it a place again. */
  detached?: true;
}

export interface CategoryTree {
  roots: CategoryNode[];
  /** Every category, parents before their children, in display order. */
  all: CategoryNode[];
  byId: Map<string, CategoryNode>;
  bySlug: Map<string, CategoryNode>;
}

export const loadCategoryTree = async (): Promise<CategoryTree> => {
  const docs = await Category.find().sort({ order: 1, name: 1 }).lean();
  const byId = new Map<string, CategoryNode>();
  for (const d of docs) {
    const id = String(d._id);
    byId.set(id, {
      _id: d._id as Id,
      id,
      name: d.name,
      slug: d.slug,
      // Categories from before these fields existed have none of them.
      description: d.description ?? '',
      image: d.image ?? '',
      imageFile: (d.imageFile as CategoryNode['imageFile']) ?? undefined,
      parentId: d.parentId ? String(d.parentId) : null,
      isActive: d.isActive !== false,
      displayOrder: d.order ?? 0,
      seoTitle: d.seoTitle ?? '',
      seoDescription: d.seoDescription ?? '',
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      level: 1,
      path: d.slug,
      ancestors: [],
      children: [],
      visible: d.isActive !== false,
    });
  }

  const roots: CategoryNode[] = [];
  for (const node of byId.values()) {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }

  const all: CategoryNode[] = [];
  const visit = (node: CategoryNode, parent?: CategoryNode) => {
    if (parent) {
      node.level = parent.level + 1;
      node.path = `${parent.path}/${node.slug}`;
      node.ancestors = [...parent.ancestors, parent];
      node.visible = node.isActive && parent.visible;
    }
    all.push(node);
    for (const child of node.children) visit(child, node);
  };
  for (const root of roots) visit(root);

  // Categories inside each other hang below no main category: without this nobody, admins included, would see them.
  if (all.length < byId.size) {
    const placed = new Set(all);
    for (let node of byId.values()) {
      if (placed.has(node)) continue;
      const passed = new Set<CategoryNode>();
      while (!passed.has(node)) {
        passed.add(node);
        node = byId.get(node.parentId!)!;
      }
      const parent = byId.get(node.parentId!)!;
      parent.children = parent.children.filter((c) => c !== node);
      node.parentId = null;
      node.detached = true;
      roots.push(node);
      visit(node);
      for (const n of subtree(node)) placed.add(n);
    }
  }

  return { roots, all, byId, bySlug: new Map(all.map((n) => [n.slug, n])) };
};

/** Does the way up from this category come back to it? Read from the database, one category at a time. */
export const isInsideItself = async (id: string) => {
  const passed = new Set<string>();
  let at: string | null = id;
  while (at && !passed.has(at)) {
    passed.add(at);
    const above: { parentId?: Id | null } | null = await Category.findById(at).select('parentId').lean();
    at = above?.parentId ? String(above.parentId) : null;
  }
  return at === id;
};

/** The category and everything below it. */
export const subtree = (node: CategoryNode): CategoryNode[] => [node, ...node.children.flatMap(subtree)];

/** The categories whose products a customer sees on this category's page. */
export const visibleSubtree = (node: CategoryNode) => subtree(node).filter((n) => n.visible);

/** How many levels the category spans, itself included. */
export const subtreeHeight = (node: CategoryNode): number => 1 + Math.max(0, ...node.children.map(subtreeHeight));

/** Products directly in each category: id -> count. */
export const countProducts = async (match: Record<string, unknown>) => {
  const rows: { _id: Id | null; n: number }[] = await Product.aggregate([
    { $match: match },
    { $group: { _id: '$categoryId', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
};

/** Products customers can find in the shop, per category. */
export const countListedProducts = () => countProducts(LISTED);

export const sumCounts = (nodes: CategoryNode[], counts: Map<string, number>) =>
  nodes.reduce((sum, n) => sum + (counts.get(n.id) ?? 0), 0);

/**
 * Products made before categories had ids know only their category's slug: give them the id.
 * Runs on startup; does nothing once every product is linked.
 */
export const linkProductsToCategories = async () => {
  const unlinked = { categoryId: null };
  const slugs: string[] = await Product.distinct('category', unlinked);
  if (!slugs.length) return 0;
  const categories = await Category.find({ slug: { $in: slugs } }).select('slug').lean();
  if (!categories.length) return 0;
  const result = await Product.bulkWrite(
    categories.map((c) => ({
      updateMany: { filter: { ...unlinked, category: c.slug }, update: { $set: { categoryId: c._id } }, timestamps: false },
    })),
  );
  return result.modifiedCount;
};
