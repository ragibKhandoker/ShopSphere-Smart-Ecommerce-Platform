import type {
  ChatUnreadCountResponse,
  ConversationListResponse,
  ConversationResponse,
  MessageListResponse,
  ReadConversationResponse,
  SendMessageResponse,
  StartConversationResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import {
  ChatError,
  closeConversation,
  getConversation,
  listConversations,
  listMessages,
  markConversationRead,
  sendMessage,
  startConversation,
  unreadCount,
} from '../services/chat.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import {
  conversationRequest,
  listConversationsRequest,
  listMessagesRequest,
  sendMessageRequest,
  startConversationRequest,
} from '../validators/chatValidator.ts';

// Customer–seller chat (/api/v1/chat, docs/CHAT.md). The same things can be done over the live connection
// (sockets/chatSocket.ts); both go through services/chat.ts.

const me = (req: Request) => (req as Request & { user: { id: string } }).user.id;

/** A ChatError becomes its reply; anything else goes on to errorMiddleware. */
const answer =
  <R extends Response>(handler: (req: Request, res: R) => Promise<unknown>) =>
  async (req: Request, res: R) => {
    try {
      await handler(req, res);
    } catch (err) {
      if (!(err instanceof ChatError)) throw err;
      fail(res, err.status, err.code, err.message, err.retryAfter ? { retryAfter: err.retryAfter } : {});
    }
  };

// GET /api/v1/chat/conversations?search=&filter=&page=&limit=
export const getConversations = answer(async (req: Request, res: Reply<ConversationListResponse>) => {
  res.json({ success: true, ...(await listConversations(me(req), validated(req, listConversationsRequest).query)) });
});

// POST /api/v1/chat/conversations   { sellerId, productId? }
export const openConversation = answer(async (req: Request, res: Reply<StartConversationResponse>) => {
  const { conversation, created } = await startConversation(me(req), validated(req, startConversationRequest).body);
  res.status(created ? 201 : 200).json({ success: true, conversation, created });
});

// GET /api/v1/chat/conversations/:id
export const getConversationById = answer(async (req: Request, res: Reply<ConversationResponse>) => {
  res.json({ success: true, conversation: await getConversation(me(req), validated(req, conversationRequest).params.id) });
});

// GET /api/v1/chat/conversations/:id/messages?before=&limit=
export const getMessages = answer(async (req: Request, res: Reply<MessageListResponse>) => {
  const { params, query } = validated(req, listMessagesRequest);
  res.json({ success: true, ...(await listMessages(me(req), params.id, query)) });
});

// POST /api/v1/chat/conversations/:id/messages   { content, clientId?, productId? }
export const postMessage = answer(async (req: Request, res: Reply<SendMessageResponse>) => {
  const { params, body } = validated(req, sendMessageRequest);
  const { message, conversation, repeated } = await sendMessage(me(req), params.id, body);
  res.status(repeated ? 200 : 201).json({ success: true, message, conversation });
});

// PATCH /api/v1/chat/conversations/:id/read
export const readConversation = answer(async (req: Request, res: Reply<ReadConversationResponse>) => {
  res.json({ success: true, ...(await markConversationRead(me(req), validated(req, conversationRequest).params.id)) });
});

// PATCH /api/v1/chat/conversations/:id/close
export const endConversation = answer(async (req: Request, res: Reply<ConversationResponse>) => {
  res.json({ success: true, conversation: await closeConversation(me(req), validated(req, conversationRequest).params.id) });
});

// GET /api/v1/chat/unread-count
export const getChatUnreadCount = answer(async (req: Request, res: Reply<ChatUnreadCountResponse>) => {
  res.json({ success: true, unread: await unreadCount(me(req)) });
});
