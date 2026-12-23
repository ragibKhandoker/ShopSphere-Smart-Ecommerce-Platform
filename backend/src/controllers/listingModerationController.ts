import type {
  ApiMessage,
  ModerationAnalyticsResponse,
  ModerationAuditResponse,
  ModerationDecisionResponse,
  ModerationListingResponse,
  ModerationPreviewResponse,
  ModerationQueueResponse,
  ModerationRuleDeleteResponse,
  ModerationRuleResponse,
  ModerationRulesResponse,
  ModerationStatus,
  SellerModerationDetailResponse,
  SellerModerationListResponse,
} from '@shopsphere/shared';
import type { Request } from 'express';
import mongoose from 'mongoose';
import { validated } from '../middleware/validateMiddleware.ts';
import ModerationRule from '../models/ModerationRule.ts';
import { audit } from '../services/auditLog.ts';
import { emptyContext, evaluateListing, isAsyncRule, sellerReasons } from '../services/listingModeration/engine.ts';
import { engineConfig, listingInputOf, writeAudit } from '../services/listingModeration/listing-moderation.service.ts';
import { DECISION_MESSAGES, decideListing, listingDetail, moderationAnalytics, moderationAuditLogs, moderationQueue, ruleJson, ruleStats, sellerListingDetail, sellerListings, type AdminDecision } from '../services/listingModeration/reviews.ts';
import { clearRuleCache, loadRules } from '../services/listingModeration/rules.ts';
import { loadCategoryTree } from '../services/categoryTree.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import {
  analyticsRequest,
  approveRequest,
  auditLogsRequest,
  createRuleRequest,
  decisionRequest,
  escalateRequest,
  listRulesRequest,
  listingRequest,
  previewRequest,
  queueRequest,
  ruleIdRequest,
  sellerListingsRequest,
  updateRuleRequest,
} from '../validators/listingModerationValidator.ts';

// Listing moderation (docs/LISTING_MODERATION.md). Admin routes: /api/v1/admin/moderation; seller routes:
// /api/v1/seller/moderation (own listings only, and never the rules, keywords or scores behind a decision).

const me = (req: Request) => (req as Request & { user: { id: string } }).user.id;
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SEVERITY = ['low', 'medium', 'high', 'critical'];
const ACTIONS = ['allow', 'flag', 'review', 'reject'];

const ruleNotFound = (res: Parameters<typeof fail>[0]) => fail(res, 404, 'MODERATION_RULE_NOT_FOUND', 'Moderation rule not found');

// ---------- Rules ----------

// GET /rules?category=&search=&includeArchived=
export const listRules = async (req: Request, res: Reply<ModerationRulesResponse>) => {
  const q = validated(req, listRulesRequest).query;
  await loadRules(); // the built-in rules exist before the first visit
  const filter: Record<string, unknown> = {};
  if (!q.includeArchived) filter.archived = false;
  if (q.category) filter.category = q.category;
  if (q.search) filter.$or = [{ name: new RegExp(escapeRegex(q.search), 'i') }, { ruleId: new RegExp(escapeRegex(q.search), 'i') }];
  const [docs, stats] = await Promise.all([ModerationRule.find(filter).sort({ category: 1, ruleId: 1 }).lean(), ruleStats()]);
  res.json({ success: true, rules: docs.map((d) => ruleJson(d as never, stats.get(d.ruleId) ?? { hits: 0, listings: 0, overturned: 0, upheld: 0 })) });
};

/** The next free CUSTOM-### id. */
const nextCustomId = async () => {
  const last = (await ModerationRule.find({ ruleId: /^CUSTOM-\d+$/ }).select('ruleId').lean()).map((r) => Number(String(r.ruleId).slice(7)) || 0);
  return `CUSTOM-${String((last.length ? Math.max(...last) : 0) + 1).padStart(3, '0')}`;
};

// POST /rules
export const createRule = async (req: Request, res: Reply<ModerationRuleResponse>) => {
  const body = validated(req, createRuleRequest).body;
  try {
    const rule = await ModerationRule.create({
      ...body,
      ruleId: body.ruleId ?? (await nextCustomId()),
      threshold: body.threshold ?? 0.6,
      system: false,
      protected: false,
      analyzer: null,
      createdBy: me(req),
      updatedBy: me(req),
    });
    clearRuleCache();
    await writeAudit({ actor: me(req), actorRole: 'admin', action: 'rule_created', rule: rule._id, reason: `${rule.ruleId} ${rule.name}`, ruleIds: [rule.ruleId] });
    audit(req, { action: 'moderation_rule.created', category: 'security', description: `Moderation rule created: ${rule.ruleId}`, resourceType: 'moderation_rule', resourceId: rule._id, metadata: { ruleId: rule.ruleId, severity: rule.severity, action: rule.action } });
    res.status(201).json({ success: true, rule: ruleJson(rule.toObject() as never) });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return fail(res, 409, 'MODERATION_RULE_EXISTS', 'Another rule already has this rule id.', { errors: { ruleId: 'This rule id is taken' } });
    throw err;
  }
};

// PATCH /rules/:id
// Built-in rules: their detection (analyzer) stays; everything else can be tuned. Protected rules: turning them off,
// lowering their severity, softening their action, raising their threshold or removing keywords/patterns needs a
// changeReason, which is kept in the audit log.
export const updateRule = async (req: Request, res: Reply<ModerationRuleResponse>) => {
  const { params, body } = validated(req, updateRuleRequest);
  const rule = await ModerationRule.findById(params.id);
  if (!rule) return ruleNotFound(res);
  const { changeReason, ...changes } = body;
  if (rule.protected) {
    const weakened =
      changes.enabled === false ||
      (changes.severity !== undefined && SEVERITY.indexOf(changes.severity) < SEVERITY.indexOf(rule.severity)) ||
      (changes.action !== undefined && ACTIONS.indexOf(changes.action) < ACTIONS.indexOf(rule.action)) ||
      (changes.threshold !== undefined && changes.threshold > rule.threshold) ||
      (changes.keywords !== undefined && changes.keywords.length < rule.keywords.length) ||
      (changes.patterns !== undefined && changes.patterns.length < rule.patterns.length);
    if (weakened && !changeReason) {
      return fail(res, 409, 'MODERATION_RULE_PROTECTED', 'This is a core marketplace policy rule. Say why you are weakening it (changeReason).', { errors: { changeReason: 'Required to weaken a protected rule' } });
    }
  }
  const action = changes.action ?? rule.action;
  const severity = changes.severity ?? rule.severity;
  if (action === 'reject' && severity !== 'critical') return fail(res, 400, 'VALIDATION_ERROR', 'Only critical rules may reject listings automatically', { errors: { action: 'Only critical rules may reject automatically' } });
  if (rule.detectionType === 'keywords' && changes.keywords?.length === 0) return fail(res, 400, 'VALIDATION_ERROR', 'A keyword rule needs at least one keyword', { errors: { keywords: 'Add at least one keyword' } });
  if (rule.detectionType === 'pattern' && changes.patterns?.length === 0) return fail(res, 400, 'VALIDATION_ERROR', 'A pattern rule needs at least one pattern', { errors: { patterns: 'Add at least one pattern' } });
  const before = { enabled: rule.enabled, severity: rule.severity, action: rule.action, threshold: rule.threshold };
  rule.set({ ...changes, updatedBy: me(req) });
  await rule.save();
  clearRuleCache();
  const changed = Object.keys(changes);
  await writeAudit({ actor: me(req), actorRole: 'admin', action: 'rule_updated', rule: rule._id, ruleIds: [rule.ruleId], reason: `${changed.join(', ')}${changeReason ? ` · ${changeReason}` : ''}`.slice(0, 1900) });
  audit(req, {
    action: 'moderation_rule.updated',
    category: 'security',
    ...(rule.protected && changes.enabled === false && { status: 'WARNING', severity: 'medium' }),
    description: `Moderation rule updated: ${rule.ruleId}`,
    resourceType: 'moderation_rule',
    resourceId: rule._id,
    metadata: { ruleId: rule.ruleId, fields: changed, before, ...(changeReason && { changeReason }) },
  });
  res.json({ success: true, rule: ruleJson(rule.toObject() as never) });
};

// DELETE /rules/:id
// Built-in rules can't be deleted (turn them off instead). A custom rule that has already decided listings is archived,
// so their reports keep pointing to it; one that never matched is deleted.
export const deleteRule = async (req: Request, res: Reply<ModerationRuleDeleteResponse>) => {
  const { id } = validated(req, ruleIdRequest).params;
  const rule = await ModerationRule.findById(id);
  if (!rule) return ruleNotFound(res);
  if (rule.system) return fail(res, 409, 'MODERATION_RULE_PROTECTED', 'Built-in rules can’t be deleted. Turn the rule off instead.');
  const used = await mongoose.model('ListingModeration').exists({ 'hits.ruleId': rule.ruleId });
  if (used) {
    rule.set({ archived: true, enabled: false, updatedBy: me(req) });
    await rule.save();
  } else {
    await rule.deleteOne();
  }
  clearRuleCache();
  await writeAudit({ actor: me(req), actorRole: 'admin', action: used ? 'rule_archived' : 'rule_deleted', rule: used ? rule._id : null, ruleIds: [rule.ruleId], reason: rule.name });
  audit(req, { action: 'moderation_rule.deleted', category: 'security', status: 'WARNING', severity: 'low', description: `Moderation rule ${used ? 'archived' : 'deleted'}: ${rule.ruleId}`, resourceType: 'moderation_rule', resourceId: rule._id, metadata: { ruleId: rule.ruleId, archived: Boolean(used) } });
  res.json({ success: true, deleted: !used, archived: Boolean(used) });
};

// POST /rules/preview   What the rules would decide for a listing. Nothing is saved; no AI provider is asked.
export const previewRules = async (req: Request, res: Reply<ModerationPreviewResponse>) => {
  const b = validated(req, previewRequest).body;
  const rules = await loadRules();
  const input = listingInputOf({ title: b.title, description: b.description, brand: b.brand, category: b.category, tags: b.tags, highlights: b.highlights, price: b.price, oldPrice: b.oldPrice });
  const tree = await loadCategoryTree();
  const node = b.category ? tree.bySlug.get(b.category) : undefined;
  const ctx = { ...emptyContext(), categoryPath: node ? [...node.ancestors.map((a) => a.slug), node.slug] : b.category ? [b.category] : [] };
  const decision = evaluateListing(input, rules.filter((r) => !isAsyncRule(r)), ctx, engineConfig());
  res.json({ success: true, decision, reasons: sellerReasons(decision.hits, rules) });
};

// ---------- Queue & review ----------

// GET /queue?status=&category=&severity=&search=&page=&limit=
export const getQueue = async (req: Request, res: Reply<ModerationQueueResponse>) => {
  const q = validated(req, queueRequest).query;
  res.json({ success: true, ...(await moderationQueue({ ...q, status: q.status as 'all' | 'attention' | ModerationStatus })) });
};

// GET /listings/:productId
export const getListing = async (req: Request, res: Reply<ModerationListingResponse>) => {
  const { productId } = validated(req, listingRequest).params;
  const listing = await listingDetail(productId);
  if (!listing) return fail(res, 404, 'MODERATION_LISTING_NOT_FOUND', 'Listing not found');
  res.json({ success: true, listing });
};

const AUDIT_ACTION = { approve: 'listing.approved', reject: 'listing.rejected', request_changes: 'listing.changes_requested', escalate: 'listing.escalated', suspend: 'listing.reviewed' } as const;

const decide = (decision: AdminDecision) => async (req: Request, res: Reply<ModerationDecisionResponse>) => {
  const { params, body } =
    decision === 'approve' ? validated(req, approveRequest) : decision === 'escalate' ? validated(req, escalateRequest) : validated(req, decisionRequest);
  const reason = (body as { reason?: string })?.reason ?? '';
  const outcome = await decideListing(params.productId, decision, reason, me(req));
  if (!outcome.ok) {
    if (outcome.why === 'not_found') return fail(res, 404, 'MODERATION_LISTING_NOT_FOUND', 'Listing not found');
    if (outcome.why === 'no_seller') return fail(res, 409, 'CONFLICT', 'Only sellers’ listings are moderated. Edit ShopSphere’s own products from Products.');
    return fail(res, 409, 'MODERATION_STATE_CHANGED', 'This listing was checked or decided a moment ago. Reload it to see its current state.');
  }
  audit(req, {
    action: AUDIT_ACTION[decision],
    category: 'business',
    ...(decision === 'reject' && { status: 'WARNING', severity: 'low' }),
    description: `Listing ${decision.replace('_', ' ')}: ${params.productId}`,
    resourceType: 'product',
    resourceId: params.productId,
    metadata: { previousStatus: outcome.previous, newStatus: outcome.status },
  });
  res.json({ success: true, status: outcome.status, message: DECISION_MESSAGES[decision] });
};

export const approveListing = decide('approve');
export const rejectListing = decide('reject');
export const requestChanges = decide('request_changes');
export const escalateListing = decide('escalate');

// ---------- Analytics & audit ----------

// GET /analytics?days=30
export const getAnalytics = async (req: Request, res: Reply<ModerationAnalyticsResponse>) => {
  const { days } = validated(req, analyticsRequest).query;
  res.json({ success: true, ...(await moderationAnalytics(days)) });
};

// GET /audit-logs?productId=&action=&actorRole=&page=&limit=
export const getAuditLogs = async (req: Request, res: Reply<ModerationAuditResponse>) => {
  const q = validated(req, auditLogsRequest).query;
  res.json({ success: true, ...(await moderationAuditLogs(q)) });
};

// ---------- Sellers ----------

// GET /seller/moderation/listings?status=&page=&limit=
export const getSellerListings = async (req: Request, res: Reply<SellerModerationListResponse>) => {
  const q = validated(req, sellerListingsRequest).query;
  res.json({ success: true, ...(await sellerListings(me(req), { ...q, status: q.status as 'all' | 'attention' | ModerationStatus })) });
};

// GET /seller/moderation/listings/:productId
export const getSellerListing = async (req: Request, res: Reply<SellerModerationDetailResponse>) => {
  const { productId } = validated(req, listingRequest).params;
  const detail = await sellerListingDetail(me(req), productId);
  if (!detail) return fail(res, 404, 'MODERATION_LISTING_NOT_FOUND', 'Listing not found');
  res.json({ success: true, ...detail });
};

export type { ApiMessage };
