import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import { authenticateAccessToken, type AuthUser } from '../middleware/authMiddleware.ts';
import { sessionRoom, setRealtimeServer, userRoom } from '../services/realtime.ts';
import { registerChat, type ChatServer } from '../sockets/chatSocket.ts';
import { isTrustedOrigin } from './cors.ts';

// Socket.IO on the same port as the API, at /socket.io (services/realtime.ts sends; docs/NOTIFICATIONS.md).
//
// - Only pages of this site may connect: the same origins as the API's credentialed CORS, or the API's own
//   origin. Checked for every transport, also the WebSocket upgrade, which CORS doesn't cover.
// - Every connection carries the in-memory access token in `auth.token` and is checked like a request
//   (authMiddleware): a bad, expired or signed-out token can't connect. The error's message is the code
//   (TOKEN_EXPIRED...), so the browser knows whether to renew the token.
// - The account comes from the token, never from the client. The server puts the socket in its rooms.
// - When the token expires the connection is closed; the browser connects again with a new one. Signing out
//   closes it at once (sessionService).

export interface SocketData {
  user: AuthUser;
}

/** setTimeout can't wait longer than this (about 24 days). */
const MAX_TIMER_MS = 2 ** 31 - 1;

const sameOrigin = (req: IncomingMessage, origin: string) => {
  const proto = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim() || 'http';
  const host = req.headers['x-forwarded-host'] ?? req.headers.host ?? '';
  const candidates = [`${proto}://${host}`, `https://${host}`, `http://${host}`].map((o) => o.toLowerCase());
  return candidates.includes(origin.trim().replace(/\/+$/, '').toLowerCase());
};

/** Browsers always send Origin. Apps and scripts without one still need a valid token. */
export const isAllowedSocketOrigin = (req: IncomingMessage) => {
  const origin = req.headers.origin;
  return !origin || isTrustedOrigin(origin) || sameOrigin(req, origin);
};

export const attachRealtime = (httpServer: HttpServer) => {
  const io: ChatServer = new Server(httpServer, {
    path: '/socket.io',
    // The biggest thing a browser sends is a chat message (2000 characters).
    maxHttpBufferSize: 20_000,
    allowRequest: (req, done) => done(null, isAllowedSocketOrigin(req)),
    cors: {
      origin: (origin, done) => done(null, !origin || isTrustedOrigin(origin)),
      credentials: false,
    },
  });

  io.use(async (socket, next) => {
    try {
      const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
      const result = await authenticateAccessToken(typeof token === 'string' ? token : undefined);
      if (!result.ok) {
        return next(Object.assign(new Error(result.code), { data: { code: result.code, message: result.message } }));
      }
      socket.data.user = result.user;
      // The connection lasts as long as the token, no longer.
      const timer = setTimeout(() => socket.disconnect(true), Math.min(Math.max(result.expiresAt - Date.now(), 0), MAX_TIMER_MS));
      socket.once('disconnect', () => clearTimeout(timer));
      next();
    } catch (err) {
      console.error('[socket] handshake failed:', (err as Error).message);
      next(Object.assign(new Error('SERVER_ERROR'), { data: { code: 'SERVER_ERROR', message: 'Please try again' } }));
    }
  });

  io.on('connection', (socket) => {
    const { id, sessionId } = socket.data.user;
    void socket.join([userRoom(id), sessionRoom(sessionId)]);
    // The chat's events (sockets/chatSocket.ts). Nothing else is listened to.
    registerChat(socket);
  });

  setRealtimeServer(io as unknown as Server);
  return io;
};
