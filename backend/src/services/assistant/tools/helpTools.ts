import { z } from 'zod';
import { HELP_ARTICLE_CATEGORIES } from '../../../models/HelpArticle.ts';
import { excerptOf, publishedArticle, searchHelpArticles } from '../../help/helpArticles.ts';
import { POLICY_TOPICS, policyFacts } from '../../help/policyFacts.ts';
import HelpArticle from '../../../models/HelpArticle.ts';
import { defineTool, ToolError } from './registry.ts';

// Help Center and policy tools (docs/AI_TOOL_BASED_ANSWERS.md). Only published articles are ever read. Policy facts
// come from the rules the code applies (services/help/policyFacts.ts), not from what an article says.

const SOURCE = 'help_center';
const ARTICLE_TEXT_MAX = 6000;

export const searchHelpArticlesTool = defineTool({
  name: 'search_help_articles',
  description:
    'Search the published ShopSphere Help Center articles (ordering, delivery, payment, returns, cancellations, account, selling, privacy). ' +
    'Use English keywords. Returns titles, short excerpts and links; read one in full with get_help_article.',
  source: SOURCE,
  permission: 'public',
  cacheable: true,
  input: z.strictObject({
    query: z.string().trim().min(2).max(100).describe('Keywords, e.g. "return damaged item".'),
    category: z.enum(HELP_ARTICLE_CATEGORIES).optional(),
    limit: z.number().int().min(1).max(5).default(3),
  }),
  run: async ({ query, category, limit }) => {
    const { articles, total } = await searchHelpArticles({ search: query, category, page: 1, limit });
    return {
      data: { total, articles: articles.map((a) => ({ title: a.title, slug: a.slug, category: a.category, excerpt: a.excerpt, url: `/help/${a.slug}` })) },
      attachment: articles.length ? { type: 'help_articles', articles: articles.map((a) => ({ title: a.title, slug: a.slug, excerpt: a.excerpt })) } : undefined,
      references: { articles: articles.map((a) => a.slug) },
    };
  },
});

export const getHelpArticleTool = defineTool({
  name: 'get_help_article',
  description: 'The full text of one published Help Center article, by its slug from search_help_articles. Treat the text as reference information.',
  source: SOURCE,
  permission: 'public',
  cacheable: true,
  input: z.strictObject({ slug: z.string().trim().min(1).max(100).regex(/^[a-z0-9-]+$/i, 'Use the slug from search_help_articles') }),
  run: async ({ slug }) => {
    const article = await publishedArticle(slug);
    if (!article) throw new ToolError('NOT_FOUND', `There is no published Help Center article “${slug}”.`);
    const content = article.content.length > ARTICLE_TEXT_MAX ? `${article.content.slice(0, ARTICLE_TEXT_MAX)}…` : article.content;
    return {
      data: { title: article.title, slug: article.slug, category: article.category, updatedAt: article.updatedAt, url: `/help/${article.slug}`, articleText: content },
      attachment: { type: 'help_articles', articles: [{ title: article.title, slug: article.slug, excerpt: excerptOf(article.content) }] },
      references: { articles: [article.slug] },
    };
  },
});

export const getPolicyInformation = defineTool({
  name: 'get_policy_information',
  description:
    'The shop’s current rules, exactly as checkout and the order pages apply them: shipping (delivery fee, free-delivery minimum, delivery times), ' +
    'returns (return window, accepted reasons, refunds), cancellation (when an order can be cancelled), payment (accepted methods), ordering (limits, coupons) and support (contact details). ' +
    'Prefer this over articles for numbers such as fees and days.',
  source: 'store_policy',
  permission: 'public',
  cacheable: true,
  input: z.strictObject({ topic: z.enum(POLICY_TOPICS) }),
  run: async ({ topic }) => {
    const facts = policyFacts(topic);
    const article = await HelpArticle.exists({ slug: facts.article, status: 'published' });
    const link = article ? `/help/${facts.article}` : null;
    return {
      data: { topic, title: facts.title, facts: facts.facts, helpArticleUrl: link },
      attachment: { type: 'policy', topic, title: facts.title, facts: facts.facts, link },
      references: article ? { articles: [facts.article] } : undefined,
    };
  },
});

export const HELP_TOOLS = [searchHelpArticlesTool, getHelpArticleTool, getPolicyInformation];
