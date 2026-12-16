import type { SignInSession } from '@shopsphere/shared';
import crypto from 'node:crypto';
import type { Request } from 'express';
import mongoose from 'mongoose';
import { authConfig } from '../config/authConfig.ts';
import RefreshToken, { type RevokeReason } from '../models/RefreshToken.ts';
import UserDevice from '../models/UserDevice.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { browserVersion, describeDevice } from '../utils/userAgent.ts';
import { disconnectSessions } from './realtime.ts';

// Refresh-token sessions: sign-in, rotation with reuse detection, sign-out, listing.
// Business logic only: controllers turn the results into HTTP responses and cookies.

type UserId = mongoose.Types.ObjectId | string;

export interface ClientInfo {
  userAgent: string;
  ip: string;
}

/** The fields of a stored token these functions read. */
interface TokenDoc {
  _id: mongoose.Types.ObjectId;
  user: mongoose.Types.ObjectId;
  family: string;
  device?: mongoose.Types.ObjectId | null;
  persistent: boolean;
  sessionStartedAt: Date;
  expiresAt: Date;
  rotatedAt: Date | null;
  revokedAt: Date | null;
  userAgent: string;
  ip: string;
  createdAt: Date;
}

/** A new refresh token for the browser. `token` is the raw value: it goes into the cookie only. */
export interface IssuedToken {
  token: string;
  sessionId: string;
  persistent: boolean;
  expiresAt: Date;
}

/** SHA-256 of the raw token: what the database stores and looks up. */
export const hashToken = (raw: string) => crypto.createHash('sha256').update(raw).digest('hex');

// 48 bytes from the OS's CSPRNG -> 64 base64url characters (384 bits).
const newRawToken = () => crypto.randomBytes(48).toString('base64url');

export const clientInfo = (req: Request): ClientInfo => ({
  userAgent: (req.get('user-agent') ?? '').slice(0, 300),
  ip: (req.ip ?? '').slice(0, 64),
});

/** Sliding expiry, but never past the session's absolute limit. */
const nextExpiry = (now: Date, sessionStartedAt: Date) => {
  const cfg = authConfig();
  return new Date(Math.min(now.getTime() + cfg.refreshTtlMs, sessionStartedAt.getTime() + cfg.sessionMaxAgeMs));
};

/** Starts a session (a new token family) for a successful sign-in. */
export const startSession = async (
  userId: UserId,
  persistent: boolean,
  client: ClientInfo,
  deviceId: string | null = null,
): Promise<IssuedToken> => {
  const now = new Date();
  const token = newRawToken();
  const doc = await RefreshToken.create({
    user: userId,
    tokenHash: hashToken(token),
    family: crypto.randomUUID(),
    device: deviceId,
    persistent,
    sessionStartedAt: now,
    expiresAt: nextExpiry(now, now),
    userAgent: client.userAgent,
    ip: client.ip,
  });
  return { token, sessionId: doc.family, persistent, expiresAt: doc.expiresAt };
};

/** For a session from before devices were tracked. */
export const setSessionDevice = (sessionId: string, deviceId: string) =>
  RefreshToken.updateMany({ family: sessionId }, { $set: { device: deviceId } });

/** Revokes every token of one session. Returns how many tokens were still unrevoked. */
export const revokeFamily = async (family: string, reason: RevokeReason, userId?: UserId) => {
  const { modifiedCount } = await RefreshToken.updateMany(
    { family, revokedAt: null, ...(userId && { user: userId }) },
    { $set: { revokedAt: new Date(), revokedReason: reason } },
  );
  // Its open tabs stop getting live notifications at once.
  if (modifiedCount) disconnectSessions([family]);
  return modifiedCount;
};

/** Signs one device out. By session, so that a token being renewed right now goes too (see rotateRefreshToken). */
export const revokeDeviceSessions = async (userId: UserId, deviceId: UserId) => {
  const sessions = await RefreshToken.distinct('family', { user: userId, device: deviceId, revokedAt: null });
  if (!sessions.length) return;
  await RefreshToken.updateMany(
    { family: { $in: sessions }, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: 'device_revoked' } },
  );
  disconnectSessions(sessions);
};

/** Parallel sign-ins in one browser must not end each other: any of them may be the one whose cookie stays. */
const PARALLEL_MS = 60_000;

/**
 * After a new sign-in: ends the earlier sessions of the same browser. Its cookie holds one session, so they
 * can't be used any more (e.g. the browser was closed without "Keep me signed in") and would only look like
 * another active device.
 */
export const endReplacedSessions = (userId: UserId, deviceId: string, sessionId: string) =>
  RefreshToken.updateMany(
    {
      user: userId,
      device: deviceId,
      family: { $ne: sessionId },
      revokedAt: null,
      sessionStartedAt: { $lt: new Date(Date.now() - PARALLEL_MS) },
    },
    { $set: { revokedAt: new Date(), revokedReason: 'replaced' } },
  );

/** Signs a user out everywhere, optionally keeping one session (e.g. the one changing the password). */
export const revokeAllSessions = async (userId: UserId, reason: RevokeReason, exceptSessionId?: string) => {
  const sessions = await RefreshToken.distinct('family', {
    user: userId,
    revokedAt: null,
    ...(exceptSessionId && { family: { $ne: exceptSessionId } }),
  });
  if (!sessions.length) return 0;
  await RefreshToken.updateMany(
    { family: { $in: sessions }, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: reason } },
  );
  disconnectSessions(sessions);
  return sessions.length;
};

/** Sign-out with the cookie's token: ends that token's whole session. */
/** Whose session it was and which, when the token named one that was still live; otherwise null. */
export const revokeSessionByToken = async (raw: string, reason: RevokeReason) => {
  const doc = (await RefreshToken.findOne({ tokenHash: hashToken(raw) }).select('family user').lean()) as Pick<TokenDoc, 'family' | 'user'> | null;
  if (!doc) return null;
  const ended = await revokeFamily(doc.family, reason);
  return ended ? { userId: String(doc.user), sessionId: doc.family } : null;
};

/** Used by authMiddleware: an access token stops working as soon as its session is revoked. */
export const isSessionActive = async (sessionId: string) =>
  Boolean(await RefreshToken.exists({ family: sessionId, revokedAt: null, expiresAt: { $gt: new Date() } }));

export type RotateResult =
  | { ok: true; userId: string; sessionId: string; deviceId: string | null; next: IssuedToken | null }
  | { ok: false; reason: 'invalid' | 'expired' | 'revoked' | 'reused'; userId?: string };

/**
 * Exchanges a refresh token for the next one.
 *
 * The old token is claimed with one atomic update (it must still be active), so when several
 * requests arrive with the same token only one rotates it. The others:
 *   - within the grace period (default 10 s): a benign race (two tabs, a double request). They
 *     get a new access token but no new refresh token (next = null): the browser already holds
 *     the winner's cookie.
 *   - later: the token was copied. The whole session is revoked, the thief's and the user's
 *     copies alike, and the user has to sign in again.
 */
export const rotateRefreshToken = async (raw: string, client: ClientInfo): Promise<RotateResult> => {
  const cfg = authConfig();
  const now = new Date();
  const tokenHash = hashToken(raw);

  const claimed = (await RefreshToken.findOneAndUpdate(
    { tokenHash, rotatedAt: null, revokedAt: null, expiresAt: { $gt: now } },
    { $set: { rotatedAt: now, lastUsedAt: now } },
  ).lean()) as TokenDoc | null;

  if (claimed) {
    const token = newRawToken();
    const next = await RefreshToken.create({
      user: claimed.user,
      tokenHash: hashToken(token),
      family: claimed.family,
      device: claimed.device ?? null,
      persistent: claimed.persistent,
      sessionStartedAt: claimed.sessionStartedAt,
      expiresAt: nextExpiry(now, claimed.sessionStartedAt),
      userAgent: client.userAgent || claimed.userAgent,
      ip: client.ip || claimed.ip,
    });
    // Mark the chain; also tells us whether the session was revoked while we were rotating
    // (a sign-out racing this refresh revokes the old token too): then the new token goes as well.
    const old = (await RefreshToken.findByIdAndUpdate(claimed._id, { $set: { replacedBy: next._id } })
      .select('revokedAt')
      .lean()) as Pick<TokenDoc, 'revokedAt'> | null;
    if (!old || old.revokedAt) {
      await revokeFamily(claimed.family, 'session_revoked');
      return { ok: false, reason: 'revoked', userId: claimed.user.toString() };
    }
    return {
      ok: true,
      userId: claimed.user.toString(),
      sessionId: claimed.family,
      deviceId: claimed.device?.toString() ?? null,
      next: { token, sessionId: claimed.family, persistent: claimed.persistent, expiresAt: next.expiresAt },
    };
  }

  // Not claimable: find out why.
  const existing = (await RefreshToken.findOne({ tokenHash }).lean()) as TokenDoc | null;
  if (!existing) return { ok: false, reason: 'invalid' };
  const userId = existing.user.toString();
  if (existing.revokedAt) return { ok: false, reason: 'revoked', userId };
  if (existing.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'expired', userId };

  // Already rotated.
  if (existing.rotatedAt && now.getTime() - existing.rotatedAt.getTime() <= cfg.reuseGraceMs) {
    await RefreshToken.updateOne({ _id: existing._id }, { $set: { lastUsedAt: now } });
    return { ok: true, userId, sessionId: existing.family, deviceId: existing.device?.toString() ?? null, next: null };
  }

  await revokeFamily(existing.family, 'reuse_detected');
  return { ok: false, reason: 'reused', userId };
};

/** Each live session has exactly one active token: the latest of its chain. */
export const liveTokens = (userId: UserId) => ({ user: userId, revokedAt: null, rotatedAt: null, expiresAt: { $gt: new Date() } });

/** The user's signed-in sessions (on one device, if given), most recently active first. */
export const listSessions = async (userId: UserId, currentSessionId?: string, deviceId?: UserId): Promise<BeforeJson<SignInSession>[]> => {
  const tokens = (await RefreshToken.find({ ...liveTokens(userId), ...(deviceId && { device: deviceId }) })
    .sort({ createdAt: -1 })
    .lean()) as TokenDoc[];
  const devices = await UserDevice.find({ _id: { $in: tokens.flatMap((t) => t.device ?? []) } }).select('ip location').lean();
  // The place is that of the device's latest IP address.
  const locationOf = (t: TokenDoc) => devices.find((d) => String(d._id) === String(t.device) && d.ip === t.ip)?.location ?? '';
  return tokens.map((t) => ({
    id: t.family,
    device: describeDevice(t.userAgent),
    browserVersion: browserVersion(t.userAgent),
    ip: t.ip,
    location: locationOf(t),
    signedInAt: t.sessionStartedAt,
    // A token is issued at sign-in and at every refresh (about every 15 minutes while in use).
    lastActiveAt: t.createdAt,
    expiresAt: t.expiresAt,
    current: t.family === currentSessionId,
  }));
};
