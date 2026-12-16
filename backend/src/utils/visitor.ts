import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { accessTokenSecret, authConfig } from '../config/authConfig.ts';

// Who a search or a visit to a store is counted for, so that one person repeating it isn't many people.
// Never an account id or an IP address: only keyed hashes, different for searches and stores.
//
// A guest gets a random id in an httpOnly cookie, signed by the server: an id the browser made up is
// ignored. Deleting the cookie gives a new id, so the counters limit each network as well.

const GUEST_COOKIE = 'ss_guest';
const COOKIE_PATH = '/api';
const COOKIE_MAX_AGE = 30 * 86_400_000;

type Counted = 'search' | 'store';

export interface Visitor {
  visitor: string;
  /** Guests only: their network. */
  network?: string;
}

const hmac = (text: string, what: Counted = 'search') =>
  crypto.createHmac('sha256', accessTokenSecret()).update(`${what}:${text}`).digest('base64url');

const signed = (id: string) => `${id}.${hmac(`cookie:${id}`)}`;

const readGuestId = (req: Request): string | null => {
  const cookie = (req.headers.cookie ?? '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${GUEST_COOKIE}=`));
  const value = cookie?.slice(GUEST_COOKIE.length + 1) ?? '';
  const id = value.split('.')[0];
  const expected = Buffer.from(signed(id));
  const given = Buffer.from(value);
  return id && given.length === expected.length && crypto.timingSafeEqual(given, expected) ? id : null;
};

/** `userId`: from the access token. */
export const accountVisitor = (what: Counted, userId: string): Visitor => ({ visitor: hmac(`user:${userId}`, what) });

/** The guest behind this request. Someone new is given the cookie. */
export const guestVisitor = (what: Counted, req: Request, res: Response): Visitor => {
  let id = readGuestId(req);
  if (!id) {
    id = crypto.randomBytes(16).toString('base64url');
    res.cookie(GUEST_COOKIE, signed(id), { ...authConfig().cookie, path: COOKIE_PATH, maxAge: COOKIE_MAX_AGE });
  }
  return { visitor: hmac(`guest:${id}`, what), network: hmac(`ip:${ipKeyGenerator(req.ip ?? '')}`, what) };
};

// ---------- Consent (docs/COOKIE_CONSENT.md) ----------
// Counting searches and store visits is analytics: only with the visitor's consent. The frontend sends
// "X-Analytics-Consent: granted" when its consent cookie allows analytics; without it nothing is counted
// and no guest cookie is given.

export const ANALYTICS_CONSENT_HEADER = 'x-analytics-consent';

export const analyticsAllowed = (req: Request) => req.get(ANALYTICS_CONSENT_HEADER) === 'granted';

/** Consent withdrawn: the guest cookie goes. It is httpOnly, so only the server can remove it. */
export const forgetGuest = (req: Request, res: Response) => {
  if ((req.headers.cookie ?? '').includes(`${GUEST_COOKIE}=`)) res.clearCookie(GUEST_COOKIE, { ...authConfig().cookie, path: COOKIE_PATH });
};
