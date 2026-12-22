import type { AdminHelpArticle, HelpArticle as HelpArticleJson, HelpArticleCategory, HelpArticleStatus, HelpArticleSummary, SaveHelpArticleRequest } from '@shopsphere/shared';
import mongoose from 'mongoose';
import HelpArticle, { HELP_ARTICLE_CATEGORIES } from '../../models/HelpArticle.ts';
import { slugify } from '../../models/Product.js';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { escapeRegex } from '../productListing.ts';

// The Help Center (docs/AI_TOOL_BASED_ANSWERS.md): searching and reading published articles, for the Help Center
// pages and the shopping assistant alike, and the admins' writing, publishing and deleting.

type Id = mongoose.Types.ObjectId;
interface ArticleDoc {
  _id: Id;
  title: string;
  slug: string;
  content: string;
  category: string;
  tags: string[];
  status: string;
  publishedAt?: Date | null;
  lastUpdatedBy?: Id | { _id: Id; name?: string } | null;
  createdAt: Date;
  updatedAt: Date;
}

export const PUBLISHED = { status: 'published' } as const;

/** The first words of an article as one line, cut at a word. */
export const excerptOf = (content: string, max = 180) => {
  const text = content.replace(/^- /gm, '').replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 30))}…`;
};

export const summaryJson = (a: ArticleDoc): BeforeJson<HelpArticleSummary> => ({
  id: String(a._id),
  title: a.title,
  slug: a.slug,
  category: a.category as HelpArticleCategory,
  tags: a.tags ?? [],
  excerpt: excerptOf(a.content),
  updatedAt: a.updatedAt,
});

export const articleJson = (a: ArticleDoc): BeforeJson<HelpArticleJson> => ({ ...summaryJson(a), content: a.content, createdAt: a.createdAt });

const adminJson = (a: ArticleDoc): BeforeJson<AdminHelpArticle> => {
  const by = a.lastUpdatedBy && typeof a.lastUpdatedBy === 'object' && 'name' in a.lastUpdatedBy ? a.lastUpdatedBy : null;
  return {
    ...articleJson(a),
    status: a.status as HelpArticleStatus,
    publishedAt: a.publishedAt ?? null,
    lastUpdatedBy: by ? { id: String(by._id), name: by.name ?? '' } : null,
  };
};

// ---------- Searching ----------

const MAX_WORDS = 8;
/** Help Centers are small: matching articles are scored here rather than by the database. */
const MAX_MATCHES = 300;

/** Words of the search that carry meaning (two letters or more). */
const wordsOf = (search: string) => [...new Set(search.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2))].slice(0, MAX_WORDS);

/** How well an article fits: the title counts most, then tags, then the text. */
const scoreOf = (a: ArticleDoc, phrase: string, words: string[]) => {
  const title = a.title.toLowerCase();
  const tags = (a.tags ?? []).map((t) => t.toLowerCase());
  const content = a.content.toLowerCase();
  let score = 0;
  if (phrase && title.includes(phrase)) score += 30;
  if (phrase && tags.includes(phrase)) score += 20;
  if (phrase && content.includes(phrase)) score += 8;
  for (const w of words) {
    if (title.includes(w)) score += 6;
    if (tags.some((t) => t.includes(w))) score += 4;
    if (content.includes(w)) score += 1;
  }
  return score;
};

interface SearchOptions {
  search?: string;
  category?: string;
  status?: HelpArticleStatus | 'all';
  page: number;
  limit: number;
}

/** Articles matching a search (any of its words, in the title, tags or text), best first; else newest change first. */
const findArticles = async ({ search = '', category, status = 'published', page, limit }: SearchOptions, populate = false) => {
  const filter: Record<string, unknown> = {};
  if (status !== 'all') filter.status = status;
  if (category) filter.category = category;
  const phrase = search.trim().toLowerCase();
  const words = wordsOf(phrase);
  if (!words.length) {
    const query = HelpArticle.find(filter).sort({ updatedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit);
    if (populate) query.populate('lastUpdatedBy', 'name');
    const [docs, total] = await Promise.all([query.lean<ArticleDoc[]>(), HelpArticle.countDocuments(filter)]);
    return { docs, total };
  }
  const any = new RegExp(words.map(escapeRegex).join('|'), 'i');
  filter.$or = [{ title: any }, { tags: any }, { content: any }];
  const query = HelpArticle.find(filter).limit(MAX_MATCHES);
  if (populate) query.populate('lastUpdatedBy', 'name');
  const ranked = (await query.lean<ArticleDoc[]>())
    .map((doc) => ({ doc, score: scoreOf(doc, phrase, words) }))
    .sort((a, b) => b.score - a.score || b.doc.updatedAt.getTime() - a.doc.updatedAt.getTime());
  return { docs: ranked.slice((page - 1) * limit, page * limit).map((r) => r.doc), total: ranked.length };
};

/** The Help Center's list and the assistant's search: published articles only. */
export const searchHelpArticles = async (options: Omit<SearchOptions, 'status'>) => {
  const { docs, total } = await findArticles({ ...options, status: 'published' });
  return { articles: docs.map(summaryJson), total, page: options.page, pages: Math.ceil(total / options.limit) };
};

/** How many published articles each category has, in the categories' own order. */
export const helpCategoryCounts = async () => {
  const rows = await HelpArticle.aggregate<{ _id: HelpArticleCategory; count: number }>([{ $match: PUBLISHED }, { $group: { _id: '$category', count: { $sum: 1 } } }]);
  const counts = new Map(rows.map((r) => [r._id, r.count]));
  return HELP_ARTICLE_CATEGORIES.filter((c) => counts.has(c)).map((category) => ({ category, count: counts.get(category) ?? 0 }));
};

/** A published article by its slug; null for a draft or none. */
export const publishedArticle = async (slug: string) => HelpArticle.findOne({ slug: slug.toLowerCase(), ...PUBLISHED }).lean<ArticleDoc>();

/** Other published articles of the same category. */
export const relatedArticles = async (article: { _id: Id; category: string }, limit = 4) =>
  (await HelpArticle.find({ ...PUBLISHED, category: article.category, _id: { $ne: article._id } } as Record<string, unknown>).sort({ updatedAt: -1 }).limit(limit).lean<ArticleDoc[]>()).map(summaryJson);

// ---------- Admin ----------

export class HelpSlugTakenError extends Error {
  constructor() {
    super('Another article already uses this web address. Please choose a different one.');
  }
}

const isDuplicateSlug = (err: unknown) => (err as { code?: number; keyPattern?: Record<string, unknown> })?.code === 11000 && Boolean((err as { keyPattern?: Record<string, unknown> }).keyPattern?.slug);

/** A free slug made from the title: "returns", then "returns-2", "returns-3"… */
const freeSlugFor = async (title: string, exceptId?: Id | string) => {
  const base = slugify(title, 'article').slice(0, 80);
  const taken = new Set(
    (await HelpArticle.find({ slug: new RegExp(`^${escapeRegex(base)}(-\\d+)?$`), ...(exceptId ? { _id: { $ne: exceptId } } : {}) }).select('slug').lean()).map((a) => a.slug),
  );
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
};

export const listAdminArticles = async (options: SearchOptions) => {
  const { docs, total } = await findArticles(options, true);
  return { articles: docs.map(adminJson), total, page: options.page, pages: Math.ceil(total / options.limit) };
};

export const adminArticle = async (id: string) => {
  const doc = await HelpArticle.findById(id).populate('lastUpdatedBy', 'name').lean<ArticleDoc>();
  return doc ? adminJson(doc) : null;
};

const cleanTags = (tags: string[] = []) => [...new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean))];

export const createArticle = async (adminId: string, input: SaveHelpArticleRequest) => {
  const slug = input.slug || (await freeSlugFor(input.title));
  if (input.slug && (await HelpArticle.exists({ slug: input.slug }))) throw new HelpSlugTakenError();
  const status = input.status ?? 'draft';
  try {
    const doc = await HelpArticle.create({
      title: input.title,
      slug,
      content: input.content,
      category: input.category,
      tags: cleanTags(input.tags),
      status,
      publishedAt: status === 'published' ? new Date() : null,
      lastUpdatedBy: adminId,
    });
    return (await adminArticle(String(doc._id)))!;
  } catch (err) {
    if (isDuplicateSlug(err)) throw new HelpSlugTakenError();
    throw err;
  }
};

/** null: no such article. */
export const updateArticle = async (adminId: string, id: string, input: Partial<SaveHelpArticleRequest>) => {
  const doc = await HelpArticle.findById(id);
  if (!doc) return null;
  if (input.title !== undefined) doc.title = input.title;
  if (input.content !== undefined) doc.content = input.content;
  if (input.category !== undefined) doc.category = input.category;
  if (input.tags !== undefined) doc.tags = cleanTags(input.tags);
  if (input.slug !== undefined && input.slug !== doc.slug) {
    const slug = input.slug || (await freeSlugFor(doc.title, doc._id));
    if (await HelpArticle.exists({ slug, _id: { $ne: doc._id } })) throw new HelpSlugTakenError();
    doc.slug = slug;
  }
  if (input.status !== undefined && input.status !== doc.status) {
    doc.status = input.status;
    if (input.status === 'published') doc.publishedAt = new Date();
  }
  doc.lastUpdatedBy = new mongoose.Types.ObjectId(adminId);
  try {
    await doc.save();
  } catch (err) {
    if (isDuplicateSlug(err)) throw new HelpSlugTakenError();
    throw err;
  }
  return adminArticle(id);
};

/** true: it was there and is gone. */
export const deleteArticle = async (id: string) => (await HelpArticle.deleteOne({ _id: id })).deletedCount === 1;
