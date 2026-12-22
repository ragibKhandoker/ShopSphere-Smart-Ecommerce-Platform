import type { ChatAck, ChatClientEvents, ChatServerEvents, NotificationServerEvents } from '@shopsphere/shared';
import type { Server, Socket } from 'socket.io';
import type { SocketData } from '../config/socket.ts';
import {
  CHAT_EVENTS,
  ChatError,
  deliverPending,
  getConversation,
  markConversationRead,
  sendMessage,
  tellPresence,
  unreadCount,
} from '../services/chat.ts';
import { chatRoom, pushToUser, tabsOf } from '../services/realtime.ts';
import { roomEvent, sendEvent } from '../validators/chatValidator.ts';

// The chat's events on the live connection (docs/CHAT.md, payloads: ChatClientEvents and ChatServerEvents).
//
// - Who sends an event is the account of the connection (config/socket.ts checked its token), never a field
//   of the event. Each payload is checked like a request body; a conversation must be joined (which checks that
//   the account is in it) before typing shows there.
// - Messages go through services/chat.ts, like POST /api/v1/chat/conversations/:id/messages: saved, then sent on.
// - Typing is never saved. It is passed on at most once a second, and stops by itself after a few seconds.
// - Online: from the first open tab of an account to a few seconds after its last one closed (a reload or a new
//   token is not "offline").

type ServerEvents = ChatServerEvents & NotificationServerEvents;
export type ChatServer = Server<ChatClientEvents, ServerEvents, Record<string, never>, SocketData & ChatSocketData>;
type ChatSocket = Socket<ChatClientEvents, ServerEvents, Record<string, never>, SocketData & ChatSocketData>;

interface ChatSocketData {
  /** Joined conversations -> the other participant. */
  chats?: Map<string, string>;
}

const TYPING_STOPS_AFTER_MS = 6_000;
const TYPING_EVERY_MS = 1_000;
/** CHAT_OFFLINE_AFTER_MS: how long after its last tab closed an account counts as offline. */
const offlineAfterMs = () => {
  const n = Number(process.env.CHAT_OFFLINE_AFTER_MS);
  return Number.isInteger(n) && n >= 0 ? n : 5_000;
};
/** Events one tab may send in 10 seconds; more are dropped. */
const EVENT_BUDGET = 100;

/** Accounts whose last tab just closed: offline unless one opens again soon. */
const goingOffline = new Map<string, NodeJS.Timeout>();

const failure = (err: unknown): ChatAck => {
  if (err instanceof ChatError) return { ok: false, code: err.code, message: err.message };
  console.error('[chat] event failed:', (err as Error).message);
  return { ok: false, code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.' };
};

const invalid = (message = 'Conversation not found'): ChatAck => ({ ok: false, code: 'NOT_FOUND', message });

/** The callback of an event, or one that does nothing when the app sent none. */
const ackOf = <T>(ack: unknown) => (typeof ack === 'function' ? (ack as (r: T) => void) : () => {});

export const registerChat = (socket: ChatSocket) => {
  const userId = socket.data.user.id;
  const chats = (socket.data.chats = new Map<string, string>());
  const typing = new Map<string, { stop: NodeJS.Timeout; sentAt: number }>();

  let spent = 0;
  const budget = setInterval(() => (spent = 0), 10_000);
  const allowed = () => ++spent <= EVENT_BUDGET;

  // ---------- Presence ----------
  const pending = goingOffline.get(userId);
  if (pending) {
    // Back before anyone was told it left.
    clearTimeout(pending);
    goingOffline.delete(userId);
  } else if (tabsOf(userId) === 1) {
    void tellPresence(userId, true).catch(failure);
  }

  // What waited while the account was away: delivered once the app says it has the count.
  void unreadCount(userId)
    .then((count) =>
      socket.timeout(15_000).emit(CHAT_EVENTS.unreadCount, count, ((err: Error | null) => {
        if (!err) void deliverPending(userId).catch(failure);
      }) as never),
    )
    .catch(failure);

  // ---------- Typing ----------
  const stopTyping = (conversationId: string) => {
    const now = typing.get(conversationId);
    if (!now) return;
    clearTimeout(now.stop);
    typing.delete(conversationId);
    const otherId = chats.get(conversationId);
    if (otherId) pushToUser(otherId, CHAT_EVENTS.typing, { conversationId, userId, typing: false });
  };

  socket.on('typing:start', (event) => {
    if (!allowed()) return;
    const parsed = roomEvent.safeParse(event);
    if (!parsed.success) return;
    const { conversationId } = parsed.data;
    const otherId = chats.get(conversationId);
    if (!otherId) return;
    const now = typing.get(conversationId);
    if (now) clearTimeout(now.stop);
    const sentAt = now && Date.now() - now.sentAt < TYPING_EVERY_MS ? now.sentAt : Date.now();
    if (!now || sentAt !== now.sentAt) pushToUser(otherId, CHAT_EVENTS.typing, { conversationId, userId, typing: true });
    typing.set(conversationId, { sentAt, stop: setTimeout(() => stopTyping(conversationId), TYPING_STOPS_AFTER_MS) });
  });

  socket.on('typing:stop', (event) => {
    const parsed = roomEvent.safeParse(event);
    if (parsed.success) stopTyping(parsed.data.conversationId);
  });

  // ---------- Conversations ----------
  socket.on('chat:join', async (event, ack) => {
    const reply = ackOf<ChatAck<Record<string, unknown>>>(ack);
    if (!allowed()) return reply({ ok: false, code: 'RATE_LIMITED', message: 'Too many requests. Please wait a moment.' });
    const parsed = roomEvent.safeParse(event);
    if (!parsed.success) return reply(invalid());
    try {
      const conversation = await getConversation(userId, parsed.data.conversationId);
      chats.set(conversation.id, conversation.with.id);
      await socket.join(chatRoom(conversation.id));
      reply({ ok: true, conversation });
    } catch (err) {
      reply(failure(err));
    }
  });

  socket.on('chat:leave', async (event, ack) => {
    const reply = ackOf<ChatAck>(ack);
    const parsed = roomEvent.safeParse(event);
    if (!parsed.success) return reply(invalid());
    const { conversationId } = parsed.data;
    stopTyping(conversationId);
    chats.delete(conversationId);
    await socket.leave(chatRoom(conversationId));
    reply({ ok: true });
  });

  // ---------- Messages ----------
  socket.on('message:send', async (event, ack) => {
    const reply = ackOf<ChatAck<Record<string, unknown>>>(ack);
    if (!allowed()) return reply({ ok: false, code: 'RATE_LIMITED', message: 'You’re sending messages too fast. Please wait a moment.' });
    const parsed = sendEvent.safeParse(event);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return reply({ ok: false, code: issue?.path[0] === 'conversationId' ? 'NOT_FOUND' : 'VALIDATION_ERROR', message: issue?.message ?? 'Invalid message' });
    }
    const { conversationId, ...body } = parsed.data;
    try {
      const { message } = await sendMessage(userId, conversationId, body);
      stopTyping(conversationId);
      reply({ ok: true, message });
    } catch (err) {
      reply(failure(err));
    }
  });

  socket.on('message:read', async (event, ack) => {
    const reply = ackOf<ChatAck<Record<string, unknown>>>(ack);
    if (!allowed()) return reply({ ok: false, code: 'RATE_LIMITED', message: 'Too many requests. Please wait a moment.' });
    const parsed = roomEvent.safeParse(event);
    if (!parsed.success) return reply(invalid());
    try {
      const { read } = await markConversationRead(userId, parsed.data.conversationId);
      reply({ ok: true, read });
    } catch (err) {
      reply(failure(err));
    }
  });

  socket.on('disconnect', () => {
    clearInterval(budget);
    for (const conversationId of [...typing.keys()]) stopTyping(conversationId);
    if (tabsOf(userId) > 0 || goingOffline.has(userId)) return;
    goingOffline.set(
      userId,
      setTimeout(() => {
        goingOffline.delete(userId);
        if (tabsOf(userId) === 0) void tellPresence(userId, false).catch(failure);
      }, offlineAfterMs()),
    );
  });
};

/** Tests: nobody is about to go offline. */
export const forgetPresence = () => {
  for (const timer of goingOffline.values()) clearTimeout(timer);
  goingOffline.clear();
};
