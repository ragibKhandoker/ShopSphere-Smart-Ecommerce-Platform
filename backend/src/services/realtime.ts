import type { NotificationServerEvents } from '@shopsphere/shared';
import type { Server } from 'socket.io';

// Live pushes to signed-in browsers over Socket.IO (config/socket.ts starts the server, docs/NOTIFICATIONS.md).
//
// Rooms are given by the server only, from the verified access token: `user:<id>` for every tab of an
// account, `session:<id>` for the tabs of one sign-in. Clients can't join or leave those: there is no event
// for that. `chat:<id>` is a conversation open on a tab: only a participant can join it (sockets/chatSocket.ts).
// Without a server (scripts, most tests) every function here does nothing.

/** Events the server sends (payloads: NotificationServerEvents in the shared contract). The chat has its own (services/chat.ts). */
export const REALTIME_EVENTS = {
  /** A notification was saved for this account: { notification, unread }. */
  notificationNew: 'notification:new',
  /** Notifications were read, unread or deleted, maybe in another tab: { unread }. */
  notificationCount: 'notification:count',
} as const satisfies Record<string, keyof NotificationServerEvents>;

let io: Server | null = null;

export const setRealtimeServer = (server: Server | null) => {
  io = server;
};

/** False without a server: callers can skip the work of preparing what they would send. */
export const isRealtimeOn = () => io !== null;

export const userRoom = (userId: string) => `user:${userId}`;
export const sessionRoom = (sessionId: string) => `session:${sessionId}`;

/** A conversation that is open on a tab (chat:join, services/chatSocket.ts). */
export const chatRoom = (conversationId: string) => `chat:${conversationId}`;

/** Open tabs of an account on this server. */
export const tabsOf = (userId: string) => io?.sockets.adapter.rooms.get(userRoom(userId))?.size ?? 0;

/** Someone has this conversation open right now. */
export const isViewing = (userId: string, conversationId: string) => {
  const rooms = io?.sockets.adapter.rooms;
  const viewers = rooms?.get(chatRoom(conversationId));
  const tabs = rooms?.get(userRoom(userId));
  if (!viewers || !tabs) return false;
  for (const id of viewers) if (tabs.has(id)) return true;
  return false;
};

/** The server, for the chat (which needs the open tabs one by one). null without one. */
export const realtimeServer = () => io;

/** Sends an event to every open tab of one account, and to nobody else. */
export const pushToUser = (userId: string, event: string, payload: unknown) => {
  io?.to(userRoom(userId)).emit(event, payload);
};

/** Closes the live connections of sessions that were just signed out: their token no longer opens anything. */
export const disconnectSessions = (sessionIds: readonly string[]) => {
  if (!io || !sessionIds.length) return;
  io.in(sessionIds.map(sessionRoom)).disconnectSockets(true);
};
