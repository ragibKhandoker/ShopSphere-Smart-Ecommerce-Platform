import type { AdminHelpArticleListResponse, AdminHelpArticleResponse, ApiMessage, HelpArticleListResponse, HelpArticleResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { clearToolCache } from '../services/assistant/tools/registry.ts';
import { audit } from '../services/auditLog.ts';
import {
  adminArticle,
  articleJson,
  createArticle,
  deleteArticle,
  helpCategoryCounts,
  HelpSlugTakenError,
  listAdminArticles,
  publishedArticle,
  relatedArticles,
  searchHelpArticles,
  updateArticle,
} from '../services/help/helpArticles.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import {
  adminHelpArticleRequest,
  adminHelpArticlesRequest,
  createHelpArticleRequest,
  helpArticleRequest,
  helpArticlesRequest,
  updateHelpArticleRequest,
} from '../validators/helpArticleValidator.ts';

// The Help Center (docs/AI_TOOL_BASED_ANSWERS.md): published articles for everyone, and the admins' editor.

const me = (req: Request) => (req as Request & { user: AuthUser }).user;
const notFound = (res: Response) => fail(res, 404, 'HELP_ARTICLE_NOT_FOUND', 'Help article not found');
const slugTaken = (res: Response, err: HelpSlugTakenError) => fail(res, 409, 'HELP_SLUG_TAKEN', err.message, { errors: { slug: err.message } });

// ---------- Public ----------

// GET /api/v1/help/articles?search=&category=&page=&limit=
export const getHelpArticles = async (req: Request, res: Reply<HelpArticleListResponse>) => {
  const { query } = validated(req, helpArticlesRequest);
  const [list, categories] = await Promise.all([searchHelpArticles(query), helpCategoryCounts()]);
  res.json({ success: true, ...list, categories });
};

// GET /api/v1/help/articles/:slug   (published only: a draft answers like a missing one)
export const getHelpArticle = async (req: Request, res: Reply<HelpArticleResponse>) => {
  const { slug } = validated(req, helpArticleRequest).params;
  const article = await publishedArticle(slug);
  if (!article) return notFound(res);
  res.json({ success: true, article: articleJson(article), related: await relatedArticles(article) });
};

// ---------- Admin ----------

// GET /api/v1/admin/help-articles
export const getAdminHelpArticles = async (req: Request, res: Reply<AdminHelpArticleListResponse>) => {
  const { query } = validated(req, adminHelpArticlesRequest);
  res.json({ success: true, ...(await listAdminArticles(query)) });
};

// GET /api/v1/admin/help-articles/:id
export const getAdminHelpArticle = async (req: Request, res: Reply<AdminHelpArticleResponse>) => {
  const article = await adminArticle(validated(req, adminHelpArticleRequest).params.id);
  if (!article) return notFound(res);
  res.json({ success: true, article });
};

// POST /api/v1/admin/help-articles
export const postHelpArticle = async (req: Request, res: Reply<AdminHelpArticleResponse>) => {
  const { body } = validated(req, createHelpArticleRequest);
  try {
    const article = await createArticle(me(req).id, body);
    // The assistant's cached help answers would not know about it yet.
    clearToolCache();
    audit(req, {
      action: 'help_article.created',
      category: 'business',
      description: `Help article “${article.title}” created${article.status === 'published' ? ' and published' : ''}`,
      resourceType: 'help_article',
      resourceId: article.id,
      metadata: { slug: article.slug, status: article.status },
    });
    res.status(201).json({ success: true, article });
  } catch (err) {
    if (err instanceof HelpSlugTakenError) return slugTaken(res, err);
    throw err;
  }
};

// PATCH /api/v1/admin/help-articles/:id
export const patchHelpArticle = async (req: Request, res: Reply<AdminHelpArticleResponse>) => {
  const { params, body } = validated(req, updateHelpArticleRequest);
  try {
    const before = await adminArticle(params.id);
    const article = await updateArticle(me(req).id, params.id, body);
    if (!before || !article) return notFound(res);
    clearToolCache();
    const statusChange = before.status !== article.status ? (article.status === 'published' ? ' (published)' : ' (unpublished)') : '';
    audit(req, {
      action: 'help_article.updated',
      category: 'business',
      description: `Help article “${article.title}” updated${statusChange}`,
      resourceType: 'help_article',
      resourceId: article.id,
      metadata: { slug: article.slug, status: article.status, fields: Object.keys(body) },
    });
    res.json({ success: true, article });
  } catch (err) {
    if (err instanceof HelpSlugTakenError) return slugTaken(res, err);
    throw err;
  }
};

// DELETE /api/v1/admin/help-articles/:id
export const removeHelpArticle = async (req: Request, res: Reply<ApiMessage>) => {
  const { id } = validated(req, adminHelpArticleRequest).params;
  const article = await adminArticle(id);
  if (!article || !(await deleteArticle(id))) return notFound(res);
  clearToolCache();
  audit(
    req,
    {
      action: 'help_article.deleted',
      category: 'business',
      severity: 'low',
      description: `Help article “${article.title}” deleted`,
      resourceType: 'help_article',
      resourceId: id,
      metadata: { slug: article.slug },
    },
    { critical: true },
  );
  res.json({ success: true, message: 'Help article deleted' });
};
