// The live connection to the server (Socket.IO at /socket.io), for notifications that arrive while the page
// is open, and for the chat (ChatServerEvents / ChatClientEvents in the shared contract). One per tab: the
// notifications open it (context/NotificationContext.tsx); the chat uses the same one (liveSocket below).
//
// - It signs in with the in-memory access token, read again on every (re)connect.
// - The server refuses an expired token and closes the connection when the token runs out. Then the token
//   is renewed with the refresh cookie, like any API call (session.ts), and it connects again.
// - When the session is over (signed out elsewhere, account disabled) the app is told and signs out.
// - Lost connections (network, server restart) come back by themselves, waiting longer each time.
import type { ApiErrorCode, ChatClientEvents, ChatServerEvents, NotificationServerEvents } from '@shopsphere/shared';
import { io, type Socket } from 'socket.io-client';
import { API_ORIGIN } from '../config/api.ts';
import { accessToken } from '../utils/accessToken.ts';
import { endSession, refreshAccessToken, sessionEndReason } from './session.ts';

export type LiveSocket = Socket<NotificationServerEvents & ChatServerEvents, ChatClientEvents>;

// ---------- The connection of this tab, for whoever needs it ----------

type SocketListener = (socket: LiveSocket | null) => void;
let current: LiveSocket | null = null;
const listeners = new Set<SocketListener>();
const publish = (socket: LiveSocket | null) => {
  current = socket;
  for (const listener of listeners) listener(socket);
};

/** The open connection (null when signed out). `subscribe` is told when it is replaced; returns an unsubscribe. */
export const liveSocket = {
  get: () => current,
  subscribe: (listener: SocketListener) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

export interface LiveHandlers extends Partial<NotificationServerEvents> {
  /** Connected, also again after a lost connection: what came meanwhile is in the database, ask for it. */
  onConnect?: () => void;
  onDisconnect?: () => void;
}

const RENEWABLE: string[] = ['TOKEN_EXPIRED', 'TOKEN_INVALID', 'NO_TOKEN'] satisfies ApiErrorCode[];
const SESSION_GONE: string[] = ['SESSION_REVOKED', 'ACCOUNT_DISABLED', 'USER_NOT_FOUND'] satisfies ApiErrorCode[];
/** Renewing the token and trying again more often than this in a row means something else is wrong. */
const MAX_RENEWALS = 3;

/**
 * The API's origin: VITE_API_URL when the API is elsewhere, otherwise this site (the dev server forwards it).
 * Socket.IO has its own path (/socket.io), outside the versioned /api paths.
 */
const SERVER_URL = API_ORIGIN || undefined;

/** Opens the connection. Call the returned function to close it (sign-out, another account). */
export const connectLive = (handlers: LiveHandlers): (() => void) => {
  let closed = false;
  let renewals = 0;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  const options = {
    path: '/socket.io',
    // A function: every reconnect sends the token as it is now.
    auth: (cb) => cb({ token: accessToken.get() ?? '' }),
    transports: ['websocket', 'polling'],
    withCredentials: false,
    reconnectionDelay: 1_000,
    reconnectionDelayMax: 30_000,
  } satisfies Parameters<typeof io>[1];
  const socket: LiveSocket = SERVER_URL ? io(SERVER_URL, options) : io(options);

  /** New token, then connect again. Not at all when the session is over (endSession was called). */
  const renewAndConnect = async () => {
    if (closed) return;
    if (renewals >= MAX_RENEWALS) {
      // Wait a while, then start over: maybe the server was restarted with another secret.
      renewals = 0;
      retryTimer = setTimeout(renewAndConnect, 60_000);
      return;
    }
    renewals += 1;
    try {
      const token = await refreshAccessToken();
      if (token && !closed) socket.connect();
    } catch {
      // The server can't be reached: try again a little later.
      if (!closed) retryTimer = setTimeout(renewAndConnect, 5_000 * renewals);
    }
  };

  socket.on('connect', () => {
    renewals = 0;
    handlers.onConnect?.();
  });

  socket.on('connect_error', (err) => {
    // Refused by the server: it won't try again by itself. (Network errors are retried automatically.)
    if (socket.active) return;
    const code = err.message;
    if (SESSION_GONE.includes(code)) endSession(sessionEndReason(code as ApiErrorCode));
    else if (RENEWABLE.includes(code)) void renewAndConnect();
    else retryTimer = setTimeout(() => !closed && socket.connect(), 10_000);
  });

  socket.on('disconnect', (reason) => {
    handlers.onDisconnect?.();
    // Closed by the server: the token ran out or the session was signed out. Renewing tells which.
    if (reason === 'io server disconnect') void renewAndConnect();
  });

  if (handlers['notification:new']) socket.on('notification:new', handlers['notification:new']);
  if (handlers['notification:count']) socket.on('notification:count', handlers['notification:count']);

  publish(socket);

  return () => {
    closed = true;
    clearTimeout(retryTimer);
    socket.removeAllListeners();
    socket.disconnect();
    if (current === socket) publish(null);
  };
};
