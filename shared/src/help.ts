// Help Center articles (docs/AI_TOOL_BASED_ANSWERS.md): written by admins, read by everyone once published, and
// the source the shopping assistant answers help and policy questions from.
import type { ApiOk, IsoDate } from './common.ts';

export type HelpArticleStatus = 'draft' | 'published';

export type HelpArticleCategory = 'ordering' | 'shipping' | 'payment' | 'returns' | 'cancellations' | 'account' | 'selling' | 'privacy' | 'general';

/** A published article in a list: no body. */
export interface HelpArticleSummary {
  id: string;
  title: string;
  slug: string;
  category: HelpArticleCategory;
  tags: string[];
  /** The first words of the article, as plain text. */
  excerpt: string;
  updatedAt: IsoDate;
}

/** A published article, whole. `content` is plain text with blank lines between paragraphs and "- " list items. */
export interface HelpArticle extends HelpArticleSummary {
  content: string;
  createdAt: IsoDate;
}

/** An article as admins see it, drafts too. */
export interface AdminHelpArticle extends HelpArticle {
  status: HelpArticleStatus;
  publishedAt: IsoDate | null;
  /** The admin who changed it last; null when it came with the shop's starter articles. */
  lastUpdatedBy: { id: string; name: string } | null;
}

/** GET /api/v1/help/articles?search=&category=&page=&limit= */
export interface HelpArticleQuery {
  search?: string;
  category?: HelpArticleCategory;
  page?: number;
  limit?: number;
}

export type HelpArticleListResponse = ApiOk<{
  articles: HelpArticleSummary[];
  total: number;
  page: number;
  pages: number;
  /** How many published articles each category has. */
  categories: { category: HelpArticleCategory; count: number }[];
}>;

export type HelpArticleResponse = ApiOk<{ article: HelpArticle; related: HelpArticleSummary[] }>;

/** GET /api/v1/admin/help-articles?search=&category=&status=&page=&limit= */
export interface AdminHelpArticleQuery extends HelpArticleQuery {
  status?: HelpArticleStatus | 'all';
}

export type AdminHelpArticleListResponse = ApiOk<{ articles: AdminHelpArticle[]; total: number; page: number; pages: number }>;

export type AdminHelpArticleResponse = ApiOk<{ article: AdminHelpArticle }>;

/** POST /api/v1/admin/help-articles and PATCH .../:id (every field optional there). An empty slug is made from the title. */
export interface SaveHelpArticleRequest {
  title: string;
  slug?: string;
  content: string;
  category: HelpArticleCategory;
  tags?: string[];
  status?: HelpArticleStatus;
}
