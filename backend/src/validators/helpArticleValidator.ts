import type { SaveHelpArticleRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { HELP_ARTICLE_CATEGORIES, HELP_ARTICLE_STATUSES, HELP_CONTENT_MAX, HELP_TAGS_MAX, HELP_TITLE_MAX } from '../models/HelpArticle.ts';
import { choice, idInUrl, optionalInUrl, paging, searchText, withoutTags } from './commonValidator.ts';

// The Help Center (docs/AI_TOOL_BASED_ANSWERS.md). Articles are plain text: tags are taken out, line breaks kept.

const CATEGORY = `category must be one of: ${HELP_ARTICLE_CATEGORIES.join(', ')}`;

const plainText = (label: string, min: number, max: number) => {
  const length = `${label} must be ${min}–${max.toLocaleString('en-US')} characters`;
  return z
    .string(`Write the ${label.toLowerCase()}`)
    .overwrite((v) =>
      withoutTags(v)
        .replace(/\r\n?/g, '\n')
        .replace(/[^\P{Cc}\n\t]/gu, ' ')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim(),
    )
    .min(min, length)
    .max(max, length);
};

const slug = z
  .string('slug must be a text')
  .trim()
  .toLowerCase()
  .max(80, 'The web address can be at most 80 characters')
  .regex(/^([a-z0-9]+(-[a-z0-9]+)*)?$/, 'The web address can only have lowercase letters, numbers and single hyphens');

const tags = z
  .array(z.string('Tags must be texts').trim().max(40, 'A tag can be at most 40 characters'), 'tags must be a list')
  .max(HELP_TAGS_MAX, `At most ${HELP_TAGS_MAX} tags`);

const articleFields = {
  title: plainText('Title', 3, HELP_TITLE_MAX).transform((v) => v.replace(/\s+/g, ' ')),
  slug: slug.optional(),
  content: plainText('Content', 20, HELP_CONTENT_MAX),
  category: z.enum(HELP_ARTICLE_CATEGORIES, CATEGORY),
  tags: tags.optional(),
  status: z.enum(HELP_ARTICLE_STATUSES, 'status must be draft or published').optional(),
} satisfies Record<keyof SaveHelpArticleRequest, z.ZodType>;

const articleParams = z.object({ id: idInUrl('Help article not found', 'HELP_ARTICLE_NOT_FOUND', 404) });

// ---------- Public ----------

// GET /api/v1/help/articles?search=&category=&page=&limit=
export const helpArticlesRequest = {
  query: z.object({
    search: searchText,
    category: optionalInUrl(z.enum(HELP_ARTICLE_CATEGORIES, CATEGORY).optional()),
    ...paging(20, 50),
  }),
};

// GET /api/v1/help/articles/:slug
export const helpArticleRequest = { params: z.object({ slug: z.string().trim().toLowerCase().max(100).regex(/^[a-z0-9-]+$/, 'Help article not found') }) };

// ---------- Admin ----------

// GET /api/v1/admin/help-articles?search=&category=&status=&page=&limit=
export const adminHelpArticlesRequest = {
  query: z.object({
    search: searchText,
    category: optionalInUrl(z.enum(HELP_ARTICLE_CATEGORIES, CATEGORY).optional()),
    status: choice('status', ['all', ...HELP_ARTICLE_STATUSES], 'all'),
    ...paging(20, 100),
  }),
};

// GET /api/v1/admin/help-articles/:id   DELETE the same
export const adminHelpArticleRequest = { params: articleParams };

// POST /api/v1/admin/help-articles
export const createHelpArticleRequest = { body: z.strictObject(articleFields) };

// PATCH /api/v1/admin/help-articles/:id   (only what changes; status alone publishes or unpublishes)
export const updateHelpArticleRequest = {
  params: articleParams,
  body: z
    .strictObject({
      title: articleFields.title.optional(),
      slug: articleFields.slug,
      content: articleFields.content.optional(),
      category: articleFields.category.optional(),
      tags: articleFields.tags,
      status: articleFields.status,
    })
    .refine((v) => Object.keys(v).length > 0, 'Nothing to change'),
};
