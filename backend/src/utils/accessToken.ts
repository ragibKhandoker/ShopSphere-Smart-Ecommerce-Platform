import jwt from 'jsonwebtoken';
import { accessTokenSecret, authConfig } from '../config/authConfig.ts';

// Short-lived JWT access tokens (15 minutes by default), sent as "Authorization: Bearer …".
// Claims: sub = user id, sid = session (refresh-token family) id, role, typ = "access".
// The role is informational: authMiddleware reads the current role from the database.

const ISSUER = 'shopsphere-api';

export interface AccessTokenPayload {
  sub: string;
  sid: string;
  role: string;
  typ: 'access';
  iat: number;
  exp: number;
}

export const signAccessToken = (user: { _id: { toString(): string }; role?: unknown }, sessionId: string) =>
  jwt.sign({ sid: sessionId, role: String(user.role ?? 'customer'), typ: 'access' }, accessTokenSecret(), {
    subject: user._id.toString(),
    expiresIn: Math.max(1, Math.floor(authConfig().accessTtlMs / 1000)),
    issuer: ISSUER,
    algorithm: 'HS256',
  });

/**
 * Returns the token's claims, or throws: jwt's TokenExpiredError for an expired token,
 * JsonWebTokenError for anything else (bad signature, wrong issuer, not an access token...).
 */
export const verifyAccessToken = (token: string): AccessTokenPayload => {
  const payload = jwt.verify(token, accessTokenSecret(), { algorithms: ['HS256'], issuer: ISSUER });
  if (typeof payload === 'string' || payload.typ !== 'access' || typeof payload.sid !== 'string' || !payload.sub) {
    // Older 7-day tokens (no session id) and any other JWT signed with the secret end up here.
    throw new jwt.JsonWebTokenError('not an access token');
  }
  return payload as AccessTokenPayload;
};
