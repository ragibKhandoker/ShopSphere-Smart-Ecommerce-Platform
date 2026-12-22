import type {
  ApiMessage,
  AssistantAnalyticsResponse,
  AssistantConversationListResponse,
  AssistantConversationResponse,
  AssistantMessageResponse,
  AssistantStatusResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { ASSISTANT_SUGGESTIONS, assistantConfig } from '../config/assistant.ts';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { assistantAnalytics } from '../services/assistant/assistantAnalytics.ts';
import {
  AssistantUnavailableError,
  ConversationNotFoundError,
  conversationMessages,
  deleteConversation,
  listConversations,
  sendMessage,
  type Asker,
} from '../services/assistant/assistantService.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import {
  assistantAnalyticsRequest,
  assistantConversationRequest,
  deleteAssistantConversationRequest,
  listAssistantConversationsRequest,
  sendAssistantMessageRequest,
} from '../validators/assistantValidator.ts';

// The shopping assistant (docs/AI_TOOL_BASED_ANSWERS.md). Guests and signed-in accounts alike; who is asking comes
// only from the verified access token (optionalAuth), never from the request body.

const userOf = (req: Request) => (req as Request & { user?: AuthUser }).user;

const askerOf = (req: Request, guestToken?: string): Asker => {
  const user = userOf(req);
  return { userId: user?.id ?? null, role: user?.role ?? 'guest', guestToken };
};

const notFound = (res: Response) => fail(res, 404, 'CONVERSATION_NOT_FOUND', 'This conversation was not found. It may have expired.');
const unavailable = (res: Response, err: AssistantUnavailableError) =>
  fail(res, 503, 'ASSISTANT_UNAVAILABLE', err.reason === 'DISABLED' ? 'The shopping assistant is turned off.' : err.message);

// GET /api/v1/assistant/status
export const getAssistantStatus = (_req: Request, res: Reply<AssistantStatusResponse>) => {
  const { enabled, retentionDays, maxMessageLength } = assistantConfig();
  res.json({ success: true, enabled, retentionDays, maxMessageLength, suggestions: ASSISTANT_SUGGESTIONS });
};

// POST /api/v1/assistant/messages
export const postAssistantMessage = async (req: Request, res: Reply<AssistantMessageResponse>) => {
  const { body } = validated(req, sendAssistantMessageRequest);
  try {
    const reply = await sendMessage(askerOf(req, body.guestToken), { message: body.message, conversationId: body.conversationId });
    res.json({ success: true, ...reply });
  } catch (err) {
    if (err instanceof ConversationNotFoundError) return notFound(res);
    if (err instanceof AssistantUnavailableError) return unavailable(res, err);
    throw err;
  }
};

// GET /api/v1/assistant/conversations   (signed in)
export const getAssistantConversations = async (req: Request, res: Reply<AssistantConversationListResponse>) => {
  const { query } = validated(req, listAssistantConversationsRequest);
  res.json({ success: true, ...(await listConversations(userOf(req)!.id, query)) });
};

// GET /api/v1/assistant/conversations/:id
export const getAssistantConversation = async (req: Request, res: Reply<AssistantConversationResponse>) => {
  const { params, query } = validated(req, assistantConversationRequest);
  try {
    res.json({ success: true, ...(await conversationMessages(params.id, askerOf(req, query.guestToken), query)) });
  } catch (err) {
    if (err instanceof ConversationNotFoundError) return notFound(res);
    throw err;
  }
};

// DELETE /api/v1/assistant/conversations/:id
export const removeAssistantConversation = async (req: Request, res: Reply<ApiMessage>) => {
  const { params, body } = validated(req, deleteAssistantConversationRequest);
  if (!(await deleteConversation(params.id, askerOf(req, body.guestToken)))) return notFound(res);
  res.json({ success: true, message: 'Conversation deleted' });
};

// GET /api/v1/admin/assistant/analytics?days=30   (admin)
export const getAssistantAnalytics = async (req: Request, res: Reply<AssistantAnalyticsResponse>) => {
  const { query } = validated(req, assistantAnalyticsRequest);
  res.json({ success: true, ...(await assistantAnalytics(query.days)) });
};
