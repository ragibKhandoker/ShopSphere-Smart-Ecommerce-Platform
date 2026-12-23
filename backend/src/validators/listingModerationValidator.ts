import type { ModerationPreviewRequest, ModerationRuleRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { MODERATION_STATUSES } from '../models/Product.js';
import { MODERATION_AUDIT_ACTIONS } from '../models/ModerationAuditLog.ts';
import { MODERATION_ACTIONS, MODERATION_CATEGORIES, MODERATION_FIELDS, MODERATION_SEVERITIES } from '../models/ModerationRule.ts';
import { patternProblem } from '../services/listingModeration/rules.ts';
import { idInUrl, objectId, optionalInUrl, paging, searchText } from './commonValidator.ts';

// Listing moderation (docs/LISTING_MODERATION.md): /api/v1/admin/moderation and /api/v1/seller/moderation.
// Strict: a field the API doesn't know is refused. No request can set a listing's moderation status directly.

const clean = (v: string) => v.replace(/[\p{Cc}\s]+/gu, ' ').trim();
const label = (name: string, max: number) => z.string(`${name} must be a text`).overwrite(clean).max(max, `${name} can be at most ${max} characters`);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const STATUS_FILTERS = ['all', 'attention', ...MODERATION_STATUSES] as const;

const termList = (name: string, max: number, itemMax = 80) =>
  z
    .array(label(name, itemMax).min(1, `A ${name} can’t be empty`), `${name}s must be a list`)
    .max(max, `At most ${max} ${name}s`)
    .transform((list) => [...new Set(list.map((t) => t.toLowerCase()))]);

const patterns = z
  .array(z.string('A pattern must be a text').trim(), 'patterns must be a list')
  .max(30, 'At most 30 patterns')
  .superRefine((list, ctx) => {
    for (const p of list) {
      const problem = patternProblem(p);
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    }
  });

const requirements = z
  .strictObject({
    sellerVerification: z.boolean('sellerVerification must be true or false'),
    documentation: z.array(label('document', 120).min(2, 'A document name is too short'), 'documentation must be a list').max(10, 'At most 10 documents'),
    adminApproval: z.boolean('adminApproval must be true or false'),
  })
  .nullable();

const ruleFields = {
  name: label('name', 120).min(3, 'name must be at least 3 characters'),
  category: z.enum(MODERATION_CATEGORIES, `category must be one of: ${MODERATION_CATEGORIES.join(', ')}`),
  description: label('description', 1000).optional(),
  severity: z.enum(MODERATION_SEVERITIES, 'severity must be low, medium, high or critical'),
  keywords: termList('keyword', 500).optional(),
  patterns: patterns.optional(),
  exceptions: termList('exception', 200, 120).optional(),
  productTypes: z.array(z.string().trim().toLowerCase().regex(SLUG_RE, 'productTypes must be category slugs'), 'productTypes must be a list').max(50, 'At most 50 categories').optional(),
  contextCategories: z.array(z.string().trim().toLowerCase().regex(SLUG_RE, 'contextCategories must be category slugs'), 'contextCategories must be a list').max(50, 'At most 50 categories').optional(),
  fields: z.array(z.enum(MODERATION_FIELDS, 'Unknown field'), 'fields must be a list').max(MODERATION_FIELDS.length).optional(),
  threshold: z.number('threshold must be a number').min(0, 'threshold must be from 0 to 1').max(1, 'threshold must be from 0 to 1').optional(),
  action: z.enum(MODERATION_ACTIONS, 'action must be allow, flag, review or reject'),
  enabled: z.boolean('enabled must be true or false').optional(),
  policyReference: label('policyReference', 200).optional(),
  sellerMessage: label('sellerMessage', 500).optional(),
  requirements: requirements.optional(),
};

const RULE_ID_RE = /^[A-Z][A-Z0-9-]{2,39}$/;

export const createRuleRequest = {
  body: z
    .strictObject({
      ...ruleFields,
      ruleId: z.string('ruleId must be a text').trim().toUpperCase().regex(RULE_ID_RE, 'ruleId: 3-40 capital letters, digits and dashes, starting with a letter (e.g. CUSTOM-VAPES)').optional(),
      detectionType: z.enum(['keywords', 'pattern'], 'detectionType must be keywords or pattern'),
    })
    .superRefine((b, ctx) => {
      if (b.detectionType === 'keywords' && !b.keywords?.length) ctx.addIssue({ code: 'custom', path: ['keywords'], message: 'Add at least one keyword' });
      if (b.detectionType === 'pattern' && !b.patterns?.length) ctx.addIssue({ code: 'custom', path: ['patterns'], message: 'Add at least one pattern' });
      // Rejection without a person looking needs a rule that is sure of itself.
      if (b.action === 'reject' && b.severity !== 'critical') ctx.addIssue({ code: 'custom', path: ['action'], message: 'Only critical rules may reject listings automatically' });
    }) satisfies z.ZodType<ModerationRuleRequest>,
};

export const ruleIdRequest = { params: z.object({ id: idInUrl('Moderation rule not found', 'MODERATION_RULE_NOT_FOUND', 404) }) };

export const updateRuleRequest = {
  params: ruleIdRequest.params,
  body: z
    .strictObject({
      name: ruleFields.name.optional(),
      category: ruleFields.category.optional(),
      description: ruleFields.description,
      severity: ruleFields.severity.optional(),
      keywords: ruleFields.keywords,
      patterns: ruleFields.patterns,
      exceptions: ruleFields.exceptions,
      productTypes: ruleFields.productTypes,
      contextCategories: ruleFields.contextCategories,
      fields: ruleFields.fields,
      threshold: ruleFields.threshold,
      action: ruleFields.action.optional(),
      enabled: ruleFields.enabled,
      policyReference: ruleFields.policyReference,
      sellerMessage: ruleFields.sellerMessage,
      requirements: ruleFields.requirements,
      changeReason: label('changeReason', 500).min(5, 'Say why in a few words').optional(),
    })
    .refine((b) => Object.keys(b).some((k) => k !== 'changeReason'), 'Send something to change'),
};

export const listRulesRequest = {
  query: z.strictObject({
    category: optionalInUrl(z.enum(MODERATION_CATEGORIES, 'Unknown category').optional()),
    search: searchText,
    includeArchived: optionalInUrl(z.enum(['true', 'false'], 'includeArchived must be true or false').transform((v) => v === 'true').optional()),
  }),
};

export const previewRequest = {
  body: z.strictObject({
    title: label('title', 300).min(2, 'title must be at least 2 characters'),
    description: z.string('description must be a text').max(20_000, 'description is too long').optional(),
    brand: label('brand', 120).optional(),
    category: z.string().trim().toLowerCase().max(100).optional(),
    tags: z.array(label('tag', 60), 'tags must be a list').max(60).optional(),
    highlights: z.array(label('highlight', 300), 'highlights must be a list').max(30).optional(),
    price: z.number('price must be a number').min(0).max(100_000_000).optional(),
    oldPrice: z.number('oldPrice must be a number').min(0).max(100_000_000).optional(),
  }) satisfies z.ZodType<ModerationPreviewRequest>,
};

// ---------- Queue & review ----------

export const queueRequest = {
  query: z.strictObject({
    status: optionalInUrl(z.enum(STATUS_FILTERS, 'Unknown status').default('attention')),
    category: optionalInUrl(z.enum(MODERATION_CATEGORIES, 'Unknown category').optional()),
    severity: optionalInUrl(z.enum(MODERATION_SEVERITIES, 'Unknown severity').optional()),
    search: searchText,
    ...paging(20, 100),
  }),
};

export const listingRequest = { params: z.object({ productId: idInUrl('Listing not found', 'MODERATION_LISTING_NOT_FOUND', 404) }) };

const reasonText = label('reason', 2000);

export const approveRequest = { params: listingRequest.params, body: z.strictObject({ reason: reasonText.optional() }).optional().default({}) };
export const decisionRequest = {
  params: listingRequest.params,
  body: z.strictObject({ reason: reasonText.min(5, 'Give a reason of at least 5 characters: the seller will read it') }),
};
export const escalateRequest = {
  params: listingRequest.params,
  body: z.strictObject({ reason: reasonText.min(5, 'Add a note of at least 5 characters for the next reviewer') }),
};

export const analyticsRequest = {
  query: z.strictObject({
    days: optionalInUrl(z.coerce.number('days must be a number').int('days must be a whole number').min(1, 'days must be from 1 to 365').max(365, 'days must be from 1 to 365').default(30)),
  }),
};

export const auditLogsRequest = {
  query: z.strictObject({
    productId: optionalInUrl(objectId('productId must be a product id').optional()),
    action: optionalInUrl(z.enum(MODERATION_AUDIT_ACTIONS, 'Unknown action').optional()),
    actorRole: optionalInUrl(z.enum(['system', 'admin', 'seller'], 'actorRole must be system, admin or seller').optional()),
    ...paging(25, 100),
  }),
};

// ---------- Sellers ----------

export const sellerListingsRequest = {
  query: z.strictObject({
    status: optionalInUrl(z.enum(STATUS_FILTERS, 'Unknown status').default('all')),
    ...paging(20, 50),
  }),
};
