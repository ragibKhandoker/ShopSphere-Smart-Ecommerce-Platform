import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ApiErrorCode, ChatServerEvents } from '@shopsphere/shared';
import { chatApi } from '../api/chatApi.ts';
import { ApiError } from '../api/client.ts';
import { liveSocket, type LiveSocket } from '../api/socket.ts';
import type {
  ChatAck,
  ChatMessage,
  ChatRole,
  ChatUnreadCount,
  ConversationDetail,
  MessageNewEvent,
  PresenceEvent,
  SendMessageBody,
  TypingEvent,
} from '../types/chat.ts';
import { useAuth } from './AuthContext.jsx';

// Customer–seller chat for the whole app: the unread badge, who is online, who is typing, and sending.
//
// It uses the tab's one live connection (api/socket.ts, opened by NotificationContext). Every message:new is
// acknowledged here, once: that is what makes it "delivered" for the sender, whichever page is open. Pages
// listen with `on(...)`. Without a connection everything still works over the REST API, only not live.

type Events = Pick<ChatServerEvents, 'message:new' | 'message:sent' | 'message:delivered' | 'message:read' | 'conversation:updated'>;
type EventName = keyof Events;
type Payload<E extends EventName> = Parameters<Events[E]>[0];
type Handler<E extends EventName> = (payload: Payload<E>) => void;

export interface Presence {
  online: boolean;
  lastSeenAt: string | null;
}

interface ChatContextValue {
  /** Customers and sellers can chat; admins and visitors can't. */
  enabled: boolean;
  role: ChatRole | null;
  userId: string;
  /** Where this account's messages are. */
  home: string;
  unread: ChatUnreadCount;
  /** The live connection is open. */
  connected: boolean;
  /** Seen live since the page loaded: newer than what a list said. */
  presence: Record<string, Presence>;
  /** Conversation id -> the other side is typing there. */
  typing: Record<string, boolean>;
  on: <E extends EventName>(event: E, handler: Handler<E>) => () => void;
  /** Opens a conversation on this tab: what arrives there can be read at once. */
  join: (conversationId: string) => Promise<ConversationDetail | null>;
  leave: (conversationId: string) => void;
  /** Throws an ApiError when it couldn't be sent. */
  send: (conversationId: string, body: SendMessageBody) => Promise<ChatMessage>;
  markRead: (conversationId: string) => Promise<void>;
  typingStart: (conversationId: string) => void;
  typingStop: (conversationId: string) => void;
  /** The count after something changed it here. */
  refreshUnread: () => void;
}

const ChatContext = createContext<ChatContextValue | null>(null);

const NONE: ChatUnreadCount = { messages: 0, conversations: 0 };
const ACK_MS = 10_000;
/** Typing that wasn't stopped (a lost connection) is forgotten after this. */
const TYPING_FORGET_MS = 8_000;

export const chatHome = (role?: string) => (role === 'seller' ? '/seller/messages' : '/account/messages');

/** An event with a callback, as a promise; null when no answer came in time. */
const ask = <T,>(socket: LiveSocket, event: string, payload: unknown) =>
  new Promise<ChatAck<T> | null>((resolve) => {
    (socket.timeout(ACK_MS) as unknown as { emit: (e: string, p: unknown, cb: (err: Error | null, r: ChatAck<T>) => void) => void }).emit(
      event,
      payload,
      (err, result) => resolve(err ? null : result),
    );
  });

const STATUS: Record<string, number> = { NOT_FOUND: 404, CONFLICT: 409, RATE_LIMITED: 429, FORBIDDEN: 403, INTERNAL_ERROR: 500 };

/** A refusal over the live connection, as the same error the REST API gives. */
const failed = (result: Extract<ChatAck, { ok: false }>) =>
  new ApiError(result.message, STATUS[result.code] ?? 400, {
    code: result.code as ApiErrorCode,
    message: result.message,
  });

export function ChatProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const userId: string = user?.id ?? '';
  const role: ChatRole | null = user?.role === 'customer' || user?.role === 'seller' ? user.role : null;
  const enabled = Boolean(userId && role);

  const [socket, setSocket] = useState<LiveSocket | null>(liveSocket.get());
  const [connected, setConnected] = useState(false);
  const [unread, setUnread] = useState<ChatUnreadCount>(NONE);
  const [presence, setPresence] = useState<Record<string, Presence>>({});
  const [typing, setTyping] = useState<Record<string, boolean>>({});
  const handlers = useRef(new Map<EventName, Set<(payload: unknown) => void>>());
  const typingTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const owner = useRef(userId);
  owner.current = userId;
  /** Conversations open on this tab, to open again after a lost connection. */
  const joined = useRef(new Set<string>());

  useEffect(() => liveSocket.subscribe(setSocket), []);

  const dispatch = useCallback(<E extends EventName>(event: E, payload: Payload<E>) => {
    for (const handler of handlers.current.get(event) ?? []) handler(payload);
  }, []);

  const on = useCallback(<E extends EventName>(event: E, handler: Handler<E>) => {
    const set = handlers.current.get(event) ?? new Set();
    set.add(handler as (payload: unknown) => void);
    handlers.current.set(event, set);
    return () => void set.delete(handler as (payload: unknown) => void);
  }, []);

  const refreshUnread = useCallback(() => {
    const who = owner.current;
    if (!who || !enabled) return;
    chatApi
      .unread()
      .then(({ unread: next }) => owner.current === who && setUnread(next))
      .catch(() => {});
  }, [enabled]);

  // Another account, or none: start over.
  useEffect(() => {
    setUnread(NONE);
    setPresence({});
    setTyping({});
    joined.current = new Set();
    if (enabled) refreshUnread();
  }, [userId, enabled, refreshUnread]);

  // The live events.
  useEffect(() => {
    if (!socket || !enabled) return;
    const live = socket as unknown as {
      on: (event: string, fn: (...args: never[]) => void) => void;
      off: (event: string, fn: (...args: never[]) => void) => void;
    };
    const setOther = (conversationId: string, on: boolean) => {
      clearTimeout(typingTimers.current.get(conversationId));
      if (on) typingTimers.current.set(conversationId, setTimeout(() => setOther(conversationId, false), TYPING_FORGET_MS));
      setTyping((t) => (Boolean(t[conversationId]) === on ? t : { ...t, [conversationId]: on }));
    };
    const listeners: [string, (...args: never[]) => void][] = [
      [
        'connect',
        () => {
          setConnected(true);
          // Open again what was open: the server forgot it with the old connection.
          for (const id of joined.current) socket.emit('chat:join', { conversationId: id }, () => {});
        },
      ],
      ['disconnect', () => setConnected(false)],
      [
        'unread:count',
        (count: ChatUnreadCount, ack?: () => void) => {
          setUnread(count);
          if (typeof ack === 'function') ack();
        },
      ],
      [
        'message:new',
        (event: MessageNewEvent, ack?: (received: boolean) => void) => {
          if (typeof ack === 'function') ack(true);
          setOther(event.message.conversationId, false);
          dispatch('message:new', event);
        },
      ],
      ['message:sent', (event: MessageNewEvent) => dispatch('message:sent', event)],
      ['message:delivered', (event: Payload<'message:delivered'>) => dispatch('message:delivered', event)],
      ['message:read', (event: Payload<'message:read'>) => dispatch('message:read', event)],
      ['conversation:updated', (event: Payload<'conversation:updated'>) => dispatch('conversation:updated', event)],
      ['typing:update', ({ conversationId, typing: on }: TypingEvent) => setOther(conversationId, on)],
      ['user:online', ({ userId: id, lastSeenAt }: PresenceEvent) => setPresence((p) => ({ ...p, [id]: { online: true, lastSeenAt } }))],
      ['user:offline', ({ userId: id, lastSeenAt }: PresenceEvent) => setPresence((p) => ({ ...p, [id]: { online: false, lastSeenAt } }))],
    ];
    for (const [event, fn] of listeners) live.on(event, fn);
    setConnected(socket.connected);
    return () => {
      for (const [event, fn] of listeners) live.off(event, fn);
    };
  }, [socket, enabled, dispatch]);

  useEffect(() => {
    const timers = typingTimers.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, []);

  const join = useCallback(
    async (conversationId: string) => {
      joined.current.add(conversationId);
      if (!socket?.connected) return null;
      const result = await ask<{ conversation: ConversationDetail }>(socket, 'chat:join', { conversationId });
      return result?.ok ? result.conversation : null;
    },
    [socket],
  );

  const leave = useCallback(
    (conversationId: string) => {
      joined.current.delete(conversationId);
      if (socket?.connected) socket.emit('chat:leave', { conversationId });
    },
    [socket],
  );

  const send = useCallback(
    async (conversationId: string, body: SendMessageBody) => {
      if (socket?.connected) {
        const result = await ask<{ message: ChatMessage }>(socket, 'message:send', { conversationId, ...body });
        if (result?.ok) return result.message;
        if (result) throw failed(result);
        // No answer in time: the same clientId over HTTP finds it if it was saved after all.
      }
      return (await chatApi.send(conversationId, body)).message;
    },
    [socket],
  );

  const markRead = useCallback(
    async (conversationId: string) => {
      if (socket?.connected) {
        const result = await ask<{ read: number }>(socket, 'message:read', { conversationId });
        if (result?.ok) return;
      }
      const { unread: next } = await chatApi.read(conversationId);
      setUnread(next);
    },
    [socket],
  );

  const typingStart = useCallback((conversationId: string) => socket?.connected && socket.emit('typing:start', { conversationId }), [socket]);
  const typingStop = useCallback((conversationId: string) => socket?.connected && socket.emit('typing:stop', { conversationId }), [socket]);

  const value = useMemo<ChatContextValue>(
    () => ({
      enabled,
      role,
      userId,
      home: chatHome(role ?? undefined),
      unread,
      connected,
      presence,
      typing,
      on,
      join,
      leave,
      send,
      markRead,
      typingStart: (id) => void typingStart(id),
      typingStop: (id) => void typingStop(id),
      refreshUnread,
    }),
    [enabled, role, userId, unread, connected, presence, typing, on, join, leave, send, markRead, typingStart, typingStop, refreshUnread],
  );
  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export const useChat = () => {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChat must be used inside <ChatProvider>');
  return ctx;
};
