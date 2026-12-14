import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import { accessTokenSecret, authConfig } from '../config/authConfig.ts';

// Who a search is counted for, so that one person repeating a search isn't many people searching.
//
// A guest gets a random id in an httpOnly cookie, signed by the server: an id the browser made up is
// ignored. Deleting the cookie gives a new id, so searches are limited per network as well.

const GUEST_COOKIE = 'ss_guest';
const COOKIE_PATH = '/api/search';
const COOKIE_MAX_AGE = 30 * 86_400_000;

export interface SearchVisitor {
  visitor: string;
  /** Guests only: their network. */
  network?: string;
}

const hmac = (text: string) => crypto.createHmac('sha256', accessTokenSecret()).update(`search:${text}`).digest('base64url');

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
export const accountVisitor = (userId: string): SearchVisitor => ({ visitor: hmac(`user:${userId}`) });

/** The guest behind this request. Someone new is given the cookie. */
export const guestVisitor = (req: Request, res: Response): SearchVisitor => {
  let id = readGuestId(req);
  if (!id) {
    id = crypto.randomBytes(16).toString('base64url');
    res.cookie(GUEST_COOKIE, signed(id), { ...authConfig().cookie, path: COOKIE_PATH, maxAge: COOKIE_MAX_AGE });
  }
  return { visitor: hmac(`guest:${id}`), network: hmac(`ip:${ipKeyGenerator(req.ip ?? '')}`) };
};
