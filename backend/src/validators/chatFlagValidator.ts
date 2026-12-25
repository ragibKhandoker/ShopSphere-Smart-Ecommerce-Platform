import type { ChatAccessPurpose, ChatFlagAuditQuery, ChatFlagQuery, ChatFlagSettings } from '@shopsphere/shared';
import * as z from 'zod';
import { CHAT_FLAG_CATEGORIES, CHAT_FLAG_SEVERITIES, CHAT_FLAG_SOURCES, CHAT_FLAG_STATUSES, CHAT_FLAG_TEAMS } from '../models/FlaggedChat.ts';
import { CHAT_FLAG_AUDIT_ACTIONS, CHAT_FLAG_AUDIT_RESULTS } from '../models/FlaggedChatAuditLog.ts';
import { CHAT_ACCESS_LEVELS } from '../services/chatFlags/access.ts';
import { CHAT_RULES } from '../services/chatFlags/rules.ts';
import { choice, dayInUrl, idInUrl, OBJECT_ID_RE, objectId, optionalInUrl, paging, plainText, wholeNumber } from './commonValidator.ts';

// Flagged chats (/api/v1/admin/flagged-chats, docs/FLAGGED_CHATS.md). Every value is checked against a fixed list or a
// strict pattern before it gets near a query, so nothing a client sends can become a MongoDB operator.

const id = idInUrl('Flagged conversation not found', 'CHAT_FLAG_NOT_FOUND', 404);
const params = z.object({ id });
const PURPOSES = ['flag_review', 'escalation', 'customer_request', 'quality_check'] as const satisfies readonly ChatAccessPurpose[];
const PURPOSE = 'Choose why you need to see this conversation';
const purpose = z.enum(PURPOSES, PURPOSE);

const all = <const T extends readonly string[]>(options: T) => ['all', ...options] as const;
const inOrder = (q: { from?: string; to?: string }) => !q.from || !q.to || q.from <= q.to;
const ORDER = { error: 'from must be on or before to', path: ['to'] };

export const listChatFlagsRequest = {
  // Strict: a mistyped filter is refused, not ignored, or the admin would take the whole list for the filtered one.
  query: z
    .strictObject({
      search: optionalInUrl(z.string('search must be a text').transform((v) => v.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 254)).default('')),
      status: choice('status', ['open', 'overdue', ...all(CHAT_FLAG_STATUSES)] as const, 'all'),
      severity: choice('severity', all(CHAT_FLAG_SEVERITIES), 'all'),
      category: choice('category', all(CHAT_FLAG_CATEGORIES), 'all'),
      source: choice('source', all(CHAT_FLAG_SOURCES), 'all'),
      assignedTo: optionalInUrl(
        z
          .string('assignedTo must be a text')
          .refine((v) => v === 'me' || v === 'none' || OBJECT_ID_RE.test(v), 'assignedTo must be an admin’s id, me or none')
          .default(''),
      ),
      from: dayInUrl('from'),
      to: dayInUrl('to'),
      sort: choice('sort', ['newest', 'oldest', 'severity', 'status'] as const, 'newest'),
      ...paging(20, 50),
    })
    .refine(inOrder, ORDER) satisfies z.ZodType<ChatFlagQuery>,
};

export const chatFlagRequest = { params };
export const chatFlagAnalyticsRequest = { query: z.object({ days: choice('days', ['7', '30', '90'] as const, '30').transform(Number) }) };
export const chatFlagConversationRequest = { params, query: z.object({ purpose, page: paging(1).page }) };
export const searchConversationRequest = {
  params,
  body: z.strictObject({ text: z.string('Type what to look for').trim().min(2, 'Type at least 2 characters').max(100, 'Type at most 100 characters'), purpose }),
};
export const revealMessageRequest = { params: z.object({ id, messageId: idInUrl('Message not found', 'NOT_FOUND', 404) }), body: z.strictObject({ purpose }) };

const reason = plainText('Reason', 5, 300);
export const startReviewRequest = { params, body: z.strictObject({ status: z.literal('under_review', 'status can only be under_review here'), reason: plainText('Reason', 0, 300).default('') }) };
export const assignChatFlagRequest = { params, body: z.strictObject({ assignedTo: objectId('Choose an admin').nullable(), reason: plainText('Reason', 0, 300).default('') }) };
export const addChatFlagNoteRequest = { params, body: z.strictObject({ text: plainText('Note', 2, 2000) }) };
export const escalateChatFlagRequest = { params, body: z.strictObject({ team: z.enum(CHAT_FLAG_TEAMS, 'Choose a team'), reason: plainText('Reason', 5, 1000) }) };
export const resolveChatFlagRequest = { params, body: z.strictObject({ summary: plainText('Resolution summary', 5, 2000) }) };
export const dismissChatFlagRequest = { params, body: z.strictObject({ reason: plainText('Reason', 5, 2000) }) };
export const exportChatFlagRequest = { params, body: z.strictObject({ reason }) };

// ---------- Super admins ----------

export const chatAccessRequest = {
  params: z.object({ id: idInUrl('Admin account not found', 'NOT_FOUND', 404) }),
  body: z.strictObject({ level: z.enum(CHAT_ACCESS_LEVELS as [string, ...string[]], 'Choose an access level').nullable().transform((v) => v as (typeof CHAT_ACCESS_LEVELS)[number] | null) }),
};

const auditQuery = z
  .object({
    action: choice('action', all(CHAT_FLAG_AUDIT_ACTIONS), 'all'),
    result: choice('result', all(CHAT_FLAG_AUDIT_RESULTS), 'all'),
    adminId: optionalInUrl(objectId('adminId must be an id').optional()),
    from: dayInUrl('from'),
    to: dayInUrl('to'),
    ...paging(25, 100),
  })
  .refine(inOrder, ORDER) satisfies z.ZodType<ChatFlagAuditQuery>;
export const chatFlagAuditRequest = { query: auditQuery };
export const oneChatFlagAuditRequest = { params, query: z.object(paging(25, 100)) };

const score = (name: string) => wholeNumber(1, 100, `${name} must be a whole number from 1 to 100`);
const hours = wholeNumber(1, 2160, 'The deadline must be 1 to 2,160 hours');
const RULE_IDS = CHAT_RULES.map((r) => r.id);
export const chatFlagSettingsRequest = {
  body: z
    .strictObject({
      enabled: z.boolean('enabled must be true or false'),
      flagScore: score('The flag score'),
      mediumScore: score('The medium score'),
      highScore: score('The high score'),
      criticalScore: score('The critical score'),
      repeatedAbuse: wholeNumber(2, 20, 'Repeated abuse must be 2 to 20 messages'),
      dueHours: z.strictObject({ low: hours, medium: hours, high: hours, critical: hours }),
      retentionDays: wholeNumber(7, 3650, 'Closed flags must be kept 7 to 3,650 days'),
      disabledRules: z
        .array(z.string())
        .max(RULE_IDS.length)
        .refine((list) => list.every((r) => RULE_IDS.includes(r)), 'Unknown rule')
        .transform((list) => [...new Set(list)]),
    })
    .refine((s) => s.flagScore <= s.mediumScore && s.mediumScore <= s.highScore && s.highScore <= s.criticalScore, {
      error: 'The scores must go up: flag, medium, high, critical',
      path: ['criticalScore'],
    }) satisfies z.ZodType<ChatFlagSettings>,
};
