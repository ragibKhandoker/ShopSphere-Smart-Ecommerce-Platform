import type { AssistantMessageRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { assistantConfig } from '../config/assistant.ts';
import { choice, idInUrl, objectId, optionalInUrl, paging } from './commonValidator.ts';

// The shopping assistant (docs/AI_TOOL_BASED_ANSWERS.md). Who asks always comes from the access token: nothing
// here can name an account.

const guestToken = z
  .string('guestToken must be a text')
  .trim()
  .regex(/^[A-Za-z0-9_-]{20,64}$/, 'guestToken is not valid');

/** The customer's message: control characters out, line breaks kept, at most ASSISTANT_MAX_MESSAGE_LENGTH. */
const messageText = z
  .string('Write a message')
  .overwrite((v) =>
    v
      .replace(/\r\n?/g, '\n')
      .replace(/[^\P{Cc}\n\t]/gu, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  )
  .min(1, 'Write a message')
  .refine((v) => v.length <= assistantConfig().maxMessageLength, { error: () => `A message can be at most ${assistantConfig().maxMessageLength} characters` });

// POST /api/v1/assistant/messages
export const sendAssistantMessageRequest = {
  body: z.strictObject({
    message: messageText,
    conversationId: objectId('conversationId must be a conversation id').optional(),
    guestToken: guestToken.optional(),
  } satisfies Record<keyof AssistantMessageRequest, z.ZodType>),
};

const conversationParams = z.object({ id: idInUrl('This conversation was not found', 'CONVERSATION_NOT_FOUND', 404) });

// GET /api/v1/assistant/conversations?page=&limit=
export const listAssistantConversationsRequest = { query: z.object(paging(20, 50)) };

// GET /api/v1/assistant/conversations/:id?before=&limit=&guestToken=
export const assistantConversationRequest = {
  params: conversationParams,
  query: z.object({
    before: optionalInUrl(objectId('before must be a message id').optional()),
    limit: paging(30, 100).limit,
    guestToken: optionalInUrl(guestToken.optional()),
  }),
};

// DELETE /api/v1/assistant/conversations/:id   (guests send their token in the body)
export const deleteAssistantConversationRequest = {
  params: conversationParams,
  body: z.object({ guestToken: guestToken.optional() }).optional().default({}),
};

// GET /api/v1/admin/assistant/analytics?days=30
export const assistantAnalyticsRequest = {
  query: z.object({ days: choice('days', ['7', '30', '90'], '30').transform(Number) }),
};
