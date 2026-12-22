import type { SendMessageBody, StartConversationBody } from '@shopsphere/shared';
import * as z from 'zod';
import { MAX_MESSAGE_LENGTH } from '../models/Message.ts';
import { choice, idInUrl, objectId, optionalInUrl, paging, searchText, withoutTags } from './commonValidator.ts';

// Chat (/api/v1/chat, and the same checks for the events of the live connection: sockets/chatSocket.ts).
// Who is writing, and to whom, always comes from the access token and the conversation, never from here.

const conversationParams = z.object({ id: idInUrl('Conversation not found', 'NOT_FOUND', 404) });

/** Shown as plain text, never as HTML. Line breaks stay; other control characters become spaces. */
export const messageText = z
  .string('Write a message')
  .overwrite((v) =>
    withoutTags(v)
      .replace(/\r\n?/g, '\n')
      .replace(/[^\P{Cc}\n\t]/gu, ' ')
      .replace(/\n{4,}/g, '\n\n\n')
      .trim(),
  )
  .min(1, 'Write a message')
  .max(MAX_MESSAGE_LENGTH, `A message can be at most ${MAX_MESSAGE_LENGTH} characters`);

const clientId = z
  .string('clientId must be a text')
  .regex(/^[\w-]{1,64}$/, 'clientId must be 1–64 letters, digits, - or _')
  .optional();

const productId = objectId('Product not found').optional();

/** One message, from a request or from message:send. */
export const messageBody = z.strictObject({ content: messageText, clientId, productId } satisfies Record<keyof SendMessageBody, z.ZodType>);

// GET /api/v1/chat/conversations?search=&filter=&page=&limit=
export const listConversationsRequest = {
  query: z.object({ search: searchText, filter: choice('filter', ['all', 'unread'], 'all'), ...paging(20, 50) }),
};
export type ConversationFilters = z.output<typeof listConversationsRequest.query>;

// POST /api/v1/chat/conversations
export const startConversationRequest = {
  body: z
    .strictObject({
      sellerId: objectId('Seller not found').optional(),
      store: z.string('store must be a text').trim().toLowerCase().min(1).max(60, 'Store not found').optional(),
      productId,
    } satisfies Record<keyof StartConversationBody, z.ZodType>)
    .refine(({ sellerId, store, productId }) => sellerId || store || productId, { error: 'Choose a shop to message', path: ['store'] }),
};

// GET /api/v1/chat/conversations/:id, PATCH /:id/read, PATCH /:id/close
export const conversationRequest = { params: conversationParams };

// GET /api/v1/chat/conversations/:id/messages?before=&limit=
export const listMessagesRequest = {
  params: conversationParams,
  query: z.object({
    before: optionalInUrl(objectId('before must be a message id').optional()),
    limit: paging(20, 50).limit,
  }),
};

// POST /api/v1/chat/conversations/:id/messages
export const sendMessageRequest = { params: conversationParams, body: messageBody };

/** The conversation an event of the live connection is about. */
export const roomEvent = z.object({ conversationId: objectId('Conversation not found') });
export const sendEvent = messageBody.extend({ conversationId: objectId('Conversation not found') });
