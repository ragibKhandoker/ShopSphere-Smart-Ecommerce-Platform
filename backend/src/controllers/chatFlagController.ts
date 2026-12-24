import type {
  ApiOk,
  ChatFlagAccessResponse,
  ChatFlagAdminsResponse,
  ChatFlagAnalyticsResponse,
  ChatFlagAssigneesResponse,
  ChatFlagAuditCheckResponse,
  ChatFlagAuditResponse,
  ChatFlagConversationResponse,
  ChatFlagExportResponse,
  ChatFlagListResponse,
  ChatFlagResponse,
  ChatFlagRevealResponse,
  ChatFlagSearchResponse,
  ChatFlagSettingsResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { chatFlagConfig } from '../config/chatFlags.ts';
import { chatViewer } from '../middleware/chatFlagMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { chatAccessLevel, ChatFlagProblem } from '../services/chatFlags/access.ts';
import { AuditUnavailableError, listAccessLog, recordAccess, verifyAccessLog } from '../services/chatFlags/accessLog.ts';
import { addNote, assigneesFor, assignFlag, closeFlag, escalateFlag, startReview } from '../services/chatFlags/actions.ts';
import { listChatAdmins, setChatAccess, updateChatFlagSettings } from '../services/chatFlags/administration.ts';
import { flagAnalytics } from '../services/chatFlags/analytics.ts';
import { exportConversation, listFlags, openFlag, revealMessage, searchConversation, viewConversation, viewFlag } from '../services/chatFlags/review.ts';
import { CHAT_RULES } from '../services/chatFlags/rules.ts';
import { chatFlagSettings } from '../services/chatFlags/settings.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import {
  addChatFlagNoteRequest,
  assignChatFlagRequest,
  chatAccessRequest,
  chatFlagAnalyticsRequest,
  chatFlagAuditRequest,
  chatFlagConversationRequest,
  chatFlagRequest,
  chatFlagSettingsRequest,
  dismissChatFlagRequest,
  escalateChatFlagRequest,
  exportChatFlagRequest,
  listChatFlagsRequest,
  oneChatFlagAuditRequest,
  resolveChatFlagRequest,
  revealMessageRequest,
  searchConversationRequest,
  startReviewRequest,
} from '../validators/chatFlagValidator.ts';

// Flagged chats (/api/v1/admin/flagged-chats, docs/FLAGGED_CHATS.md). Who is asking comes from requireChatAccess; what
// they may do with a flag is decided, and recorded, by the services.

type Handler = (req: Request, res: Response) => Promise<unknown>;

/** Answers with the refusals of the services. Nothing of this is ever kept by a browser or a proxy. */
const answer =
  <T>(handler: (req: Request, res: Reply<T>) => Promise<unknown>): Handler =>
  async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      await handler(req, res as Reply<T>);
    } catch (err) {
      if (err instanceof ChatFlagProblem) return fail(res, err.status, err.code, err.message, err.field ? { errors: { [err.field]: err.message } } : {});
      if (err instanceof AuditUnavailableError) return fail(res, 503, 'AUDIT_LOG_UNAVAILABLE', err.message);
      throw err;
    }
  };

// GET /access   (every admin: whether the menu shows the page)
export const getAccess = answer<ChatFlagAccessResponse>(async (req, res) => {
  const { level } = await chatAccessLevel((req as Request & { user: { id: string } }).user.id);
  res.json({ success: true, level });
});

// GET /
export const getFlags = answer<ChatFlagListResponse>(async (req, res) => {
  res.json({ success: true, ...(await listFlags(chatViewer(req), validated(req, listChatFlagsRequest).query)) });
});

// GET /analytics?days=
export const getAnalytics = answer<ChatFlagAnalyticsResponse>(async (req, res) => {
  res.json({ success: true, ...(await flagAnalytics(chatViewer(req), validated(req, chatFlagAnalyticsRequest).query.days)) });
});

// GET /:id
export const getFlag = answer<ChatFlagResponse>(async (req, res) => {
  res.json({ success: true, flag: await viewFlag(chatViewer(req), validated(req, chatFlagRequest).params.id) });
});

// GET /:id/conversation?purpose=&page=
export const getConversation = answer<ChatFlagConversationResponse>(async (req, res) => {
  const { params, query } = validated(req, chatFlagConversationRequest);
  res.json({ success: true, ...(await viewConversation(chatViewer(req), params.id, query)) });
});

// POST /:id/conversation/search   body: { text, purpose }   (POST, so what is searched is in no URL and no server log)
export const searchInConversation = answer<ChatFlagSearchResponse>(async (req, res) => {
  const { params, body } = validated(req, searchConversationRequest);
  res.json({ success: true, ...(await searchConversation(chatViewer(req), params.id, body)) });
});

// POST /:id/messages/:messageId/reveal   body: { purpose }
export const reveal = answer<ChatFlagRevealResponse>(async (req, res) => {
  const { params, body } = validated(req, revealMessageRequest);
  res.json({ success: true, ...(await revealMessage(chatViewer(req), params.id, params.messageId, body.purpose)) });
});

// POST /:id/export   body: { reason }
export const exportFlag = answer<ChatFlagExportResponse>(async (req, res) => {
  const { params, body } = validated(req, exportChatFlagRequest);
  res.json({ success: true, ...(await exportConversation(chatViewer(req), params.id, body.reason)) });
});

// GET /:id/assignees
export const getAssignees = answer<ChatFlagAssigneesResponse>(async (req, res) => {
  res.json({ success: true, admins: await assigneesFor(chatViewer(req), validated(req, chatFlagRequest).params.id) });
});

// PATCH /:id/status   body: { status: 'under_review', reason? }
export const setUnderReview = answer<ChatFlagResponse>(async (req, res) => {
  const { params, body } = validated(req, startReviewRequest);
  res.json({ success: true, flag: await startReview(chatViewer(req), params.id, body.reason) });
});

// PATCH /:id/assign   body: { assignedTo, reason? }
export const assign = answer<ChatFlagResponse>(async (req, res) => {
  const { params, body } = validated(req, assignChatFlagRequest);
  res.json({ success: true, flag: await assignFlag(chatViewer(req), params.id, body.assignedTo, body.reason) });
});

// POST /:id/notes   body: { text }
export const createNote = answer<ChatFlagResponse>(async (req, res) => {
  const { params, body } = validated(req, addChatFlagNoteRequest);
  res.status(201).json({ success: true, flag: await addNote(chatViewer(req), params.id, body.text) });
});

// POST /:id/escalate   body: { team, reason }
export const escalate = answer<ChatFlagResponse>(async (req, res) => {
  const { params, body } = validated(req, escalateChatFlagRequest);
  res.json({ success: true, flag: await escalateFlag(chatViewer(req), params.id, body.team, body.reason) });
});

// POST /:id/resolve   body: { summary }
export const resolve = answer<ChatFlagResponse>(async (req, res) => {
  const { params, body } = validated(req, resolveChatFlagRequest);
  res.json({ success: true, flag: await closeFlag(chatViewer(req), params.id, 'resolved', body.summary) });
});

// POST /:id/dismiss   body: { reason }
export const dismiss = answer<ChatFlagResponse>(async (req, res) => {
  const { params, body } = validated(req, dismissChatFlagRequest);
  res.json({ success: true, flag: await closeFlag(chatViewer(req), params.id, 'dismissed', body.reason) });
});

// ---------- Super admins ----------

// GET /:id/audit-logs
export const getFlagAuditLog = answer<ChatFlagAuditResponse>(async (req, res) => {
  const { params, query } = validated(req, oneChatFlagAuditRequest);
  const viewer = chatViewer(req);
  const flag = await openFlag(viewer, params.id, 'audit', 'audit_viewed');
  await recordAccess(viewer, { action: 'audit_viewed', flag });
  res.json({ success: true, ...(await listAccessLog({ flagId: params.id, ...query })) });
});

// GET /audit-logs
export const getAuditLog = answer<ChatFlagAuditResponse>(async (req, res) => {
  const { query } = validated(req, chatFlagAuditRequest);
  await recordAccess(chatViewer(req), { action: 'audit_viewed' });
  res.json({ success: true, ...(await listAccessLog(query)) });
});

// POST /audit-logs/verify
export const checkAuditLog = answer<ChatFlagAuditCheckResponse>(async (_req, res) => {
  res.json({ success: true, ...(await verifyAccessLog()) });
});

const settingsJson = async () => ({
  success: true as const,
  settings: await chatFlagSettings({ fresh: true }),
  rules: CHAT_RULES.map(({ id, category, source, reason }) => ({ id, category, source, reason })),
  aiCheck: chatFlagConfig().aiMode,
});

// GET /settings
export const getSettings = answer<ChatFlagSettingsResponse>(async (_req, res) => {
  res.json(await settingsJson());
});

// PUT /settings
export const putSettings = answer<ChatFlagSettingsResponse>(async (req, res) => {
  await updateChatFlagSettings(chatViewer(req), validated(req, chatFlagSettingsRequest).body);
  res.json(await settingsJson());
});

// GET /admins
export const getAdmins = answer<ChatFlagAdminsResponse>(async (_req, res) => {
  res.json({ success: true, admins: await listChatAdmins() });
});

// PUT /admins/:id/access   body: { level }
export const putAdminAccess = answer<ApiOk<{ admins: ChatFlagAdminsResponse['admins'] }>>(async (req, res) => {
  const { params, body } = validated(req, chatAccessRequest);
  await setChatAccess(chatViewer(req), params.id, body.level);
  res.json({ success: true, admins: await listChatAdmins() });
});
