import type { AcceptPolicyRequest, PreviewLegalPageRequest, PublishLegalPageRequest, SaveLegalPageRequest, UpdateLegalPageRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { LEGAL_CONTENT_MAX, LEGAL_DESCRIPTION_MAX, LEGAL_SEO_DESCRIPTION_MAX, LEGAL_SEO_TITLE_MAX, LEGAL_TITLE_MAX } from '../models/LegalPage.ts';
import { ACCEPTANCE_CONTEXTS } from '../models/PolicyAcceptance.ts';
import { idInUrl, plainText } from './commonValidator.ts';

// Legal pages (docs/LEGAL_PAGES.md). Their text is plain text: HTML tags are taken out, line breaks stay.

const slugInUrl = z.string().trim().toLowerCase().max(80, 'Page not found').regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Page not found');
const versionNumber = z.number('version must be a whole number').int('version must be a whole number').min(1, 'version must be 1 or more');
const revision = z.number('revision must be a whole number').int('revision must be a whole number').min(1, 'revision must be 1 or more');

/** A policy and the version somebody agrees to: also part of the sign-up form. */
export const policyVersionRef = z.strictObject({ slug: slugInUrl, version: versionNumber });

const line = (label: string, min: number, max: number) => plainText(label, min, max).transform((v) => v.replace(/\s+/g, ' '));

const texts = {
  title: line('Title', 3, LEGAL_TITLE_MAX),
  description: line('Short description', 0, LEGAL_DESCRIPTION_MAX).optional(),
  content: plainText('Content', 20, LEGAL_CONTENT_MAX),
  seoTitle: line('Search title', 0, LEGAL_SEO_TITLE_MAX).optional(),
  seoDescription: line('Search description', 0, LEGAL_SEO_DESCRIPTION_MAX).optional(),
};

const params = z.object({ id: idInUrl('Page not found', 'LEGAL_PAGE_NOT_FOUND', 404) });
const versionParams = params.extend({
  version: z
    .string()
    .regex(/^[1-9]\d{0,5}$/, 'Version not found')
    .transform(Number),
});

// GET /api/v1/legal-pages/:slug
export const legalPageRequest = { params: z.object({ slug: slugInUrl }) };

// POST /api/v1/legal-pages/:slug/accept
export const acceptPolicyRequest = {
  params: z.object({ slug: slugInUrl }),
  body: z.strictObject({ version: versionNumber, context: z.enum(ACCEPTANCE_CONTEXTS).exclude(['registration']).optional() }) satisfies z.ZodType<AcceptPolicyRequest>,
};

// ---------- Admin ----------

// GET, DELETE /api/v1/admin/legal-pages/:id, GET .../versions
export const adminLegalPageRequest = { params };

// POST /api/v1/admin/legal-pages/:id/archive
export const archiveLegalPageRequest = { params, body: z.strictObject({}).optional() };

// POST /api/v1/admin/legal-pages
export const createLegalPageRequest = {
  body: z.strictObject({
    slug: z
      .string('The web address must be a text')
      .trim()
      .toLowerCase()
      .max(80, 'The web address can be at most 80 characters')
      .regex(/^([a-z0-9]+(-[a-z0-9]+)*)?$/, 'The web address can only have lowercase letters, numbers and single hyphens')
      .optional(),
    ...texts,
  }) satisfies z.ZodType<SaveLegalPageRequest>,
};

// PATCH /api/v1/admin/legal-pages/:id
export const updateLegalPageRequest = {
  params,
  body: z
    .strictObject({ ...texts, title: texts.title.optional(), content: texts.content.optional(), revision })
    .refine((v) => Object.keys(v).length > 1, 'Nothing to change') satisfies z.ZodType<UpdateLegalPageRequest>,
};

// POST /api/v1/admin/legal-pages/preview
export const previewLegalPageRequest = {
  body: z.strictObject({ title: texts.title, description: texts.description, content: texts.content }) satisfies z.ZodType<PreviewLegalPageRequest>,
};

// POST /api/v1/admin/legal-pages/:id/publish
export const publishLegalPageRequest = {
  params,
  body: z.strictObject({
    revision,
    reviewed: z.literal(true, 'Confirm that you have reviewed the page'),
    changeNote: line('Change note', 0, 300).optional(),
    requiresAcceptance: z.boolean('requiresAcceptance must be true or false').optional(),
  }) satisfies z.ZodType<PublishLegalPageRequest>,
};

// GET /api/v1/admin/legal-pages/:id/versions/:version
export const legalPageVersionRequest = { params: versionParams };

// POST /api/v1/admin/legal-pages/:id/versions/:version/restore
export const restoreLegalPageRequest = { params: versionParams, body: z.strictObject({}).optional() };
