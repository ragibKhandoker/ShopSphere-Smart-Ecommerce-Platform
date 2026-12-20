import crypto from 'node:crypto';
import { otpSecret } from './otp.ts';

// What the browser keeps between opening a referral link and signing up: the code and an end date, signed by
// the server. Without the signature anyone could name a code that was never checked, or pass an old one as new.

const sign = (body: string) => crypto.createHmac('sha256', otpSecret()).update(`referral:${body}`).digest('base64url');

export const signReferralToken = (code: string, expiresAt: Date) => {
  const body = `${code}.${expiresAt.getTime().toString(36)}`;
  return `${body}.${sign(body)}`;
};

/** The code in it, or null when it is forged, damaged or too old. */
export const readReferralToken = (token: string, now = Date.now()) => {
  const [code = '', until = '', signature = '', ...rest] = token.split('.');
  const [given, right] = [Buffer.from(signature), Buffer.from(sign(`${code}.${until}`))];
  if (rest.length || given.length !== right.length || !crypto.timingSafeEqual(given, right)) return null;
  return Number.parseInt(until, 36) > now ? code : null;
};
