import type { TwoFactorChallengeInfo } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { isMailConfigured, sendMail } from '../config/mailer.ts';
import TwoFactorChallenge, { type CHALLENGE_PURPOSES } from '../models/TwoFactorChallenge.ts';
import {
  generateOtp,
  generateTicket,
  hashOtp,
  hashTicket,
  safeEqualHex,
  sendAllowance,
  twoFactorConfig,
  type SendBlock,
} from '../utils/otp.ts';
import { twoStepCodeEmail } from '../views/emails/authEmails.ts';
import { maskEmail } from './emailService.ts';

// Email codes for two-step sign-in. Business logic only: controllers/twoFactorController.ts turns the
// results into HTTP responses, and alone decides when a session starts.
//
//   startChallenge()   after the password was right: emails a code, returns the secret challenge token
//   resendChallenge()  the holder of the token asks for another code; the old one stops working
//   answerChallenge()  checks a code and uses it up, in a way that only one request can win

const DAY_MS = 24 * 60 * 60_000;

export type ChallengePurpose = (typeof CHALLENGE_PURPOSES)[number];
type Config = ReturnType<typeof twoFactorConfig>;

interface ChallengeDoc {
  _id: mongoose.Types.ObjectId;
  user: mongoose.Types.ObjectId;
  purpose: ChallengePurpose;
  email: string;
  tokenExpiresAt: Date;
  persistent: boolean;
  otpHash?: string;
  otpExpiresAt: Date;
  attempts: number;
  consumedAt: Date | null;
  lastSentAt: Date;
  sendCount: number;
  sendWindowStart: Date;
  daySendCount: number;
  dayWindowStart: Date;
}

/** Who the code is for. The User model is plain JS, so its inferred field types are loose. */
interface Recipient {
  _id: mongoose.Types.ObjectId;
  name?: unknown;
  email?: unknown;
}

export type SendResult =
  /** `fresh: false`: the code of a moment ago still works and no other was emailed. */
  | { status: 'sent'; fresh: boolean; challenge: TwoFactorChallengeInfo }
  | { status: 'blocked'; block: SendBlock }
  | { status: 'not-sent' }
  /** Unknown or too old: the password has to be entered again. */
  | { status: 'gone' };

export type AnswerResult =
  | { status: 'correct'; userId: mongoose.Types.ObjectId; email: string; persistent: boolean }
  | { status: 'wrong'; attemptsLeft: number }
  | { status: 'locked' | 'expired' | 'used' | 'gone' };

// The prefix keeps this hash from ever equalling a sign-up, password reset or address code.
const codeHash = (id: mongoose.Types.ObjectId, otp: string) => hashOtp(`2fa:${id}`, otp);

/** What the code page needs. Relative times, so countdowns are right whatever the browser's clock. */
const challengeInfo = (token: string, email: string, sentAt: Date, now: Date, cfg: Config): TwoFactorChallengeInfo => ({
  challengeToken: token,
  email: maskEmail(email),
  codeLength: cfg.codeLength,
  expiresIn: Math.max(0, Math.round((sentAt.getTime() + cfg.expiryMs - now.getTime()) / 1000)),
  resendIn: Math.max(0, Math.ceil((sentAt.getTime() + cfg.resendCooldownMs - now.getTime()) / 1000)),
  maxAttempts: cfg.maxAttempts,
});

/** Cooldown, codes per hour, codes per day. Returns the new counters, or how long to wait. */
const allowanceFor = (prev: ChallengeDoc | null, now: Date, cfg: Config) => {
  const hourly = sendAllowance(prev, now, cfg);
  if (!hourly.counters) return hourly;
  const dayAge = prev ? now.getTime() - prev.dayWindowStart.getTime() : DAY_MS;
  if (!prev || dayAge >= DAY_MS) return { counters: { ...hourly.counters, daySendCount: 1, dayWindowStart: now } };
  if (prev.daySendCount >= cfg.maxSendsPerDay) return { blocked: { wait: DAY_MS - dayAge, code: 'OTP_LIMIT' as const } };
  return { counters: { ...hourly.counters, daySendCount: prev.daySendCount + 1, dayWindowStart: prev.dayWindowStart } };
};

const isDuplicate = (err: unknown) => (err as { code?: number }).code === 11000;

/**
 * Saves a new code over the previous one and emails it. `saved: false`: another request was faster.
 * Nothing is kept of a code that couldn't be emailed, and it doesn't count towards the limits.
 */
const sendCode = async (
  user: Recipient,
  purpose: ChallengePurpose,
  prev: ChallengeDoc | null,
  counters: Pick<ChallengeDoc, 'sendCount' | 'sendWindowStart' | 'daySendCount' | 'dayWindowStart'>,
  login: { tokenHash: string; tokenExpiresAt: Date; persistent: boolean } | Record<string, never>,
  now: Date,
  cfg: Config,
): Promise<{ saved: boolean; delivered: boolean }> => {
  const id = prev?._id ?? new mongoose.Types.ObjectId();
  const otp = generateOtp();
  const email = user.email as string;
  const fields = {
    email,
    ...login,
    otpHash: codeHash(id, otp),
    otpExpiresAt: new Date(now.getTime() + cfg.expiryMs),
    attempts: 0,
    consumedAt: null,
    lastSentAt: now,
    ...counters,
    // Kept as long as the daily count matters.
    expiresAt: new Date(counters.dayWindowStart.getTime() + DAY_MS + cfg.challengeTtlMs),
  };

  // The lastSentAt condition (and the unique index) make simultaneous requests end with one winner.
  try {
    const saved = prev
      ? await TwoFactorChallenge.findOneAndUpdate({ _id: prev._id, lastSentAt: prev.lastSentAt }, { $set: fields })
      : await TwoFactorChallenge.create({ _id: id, user: user._id, purpose, ...fields });
    if (!saved) return { saved: false, delivered: false };
  } catch (err) {
    if (isDuplicate(err)) return { saved: false, delivered: false };
    throw err;
  }

  try {
    const expiresInMinutes = Math.round(cfg.expiryMs / 60_000);
    await sendMail({ to: email, ...twoStepCodeEmail({ name: user.name as string, otp, expiresInMinutes, purpose }) });
    return { saved: true, delivered: true };
  } catch (err) {
    console.error('[two-factor] email not sent:', (err as Error).message.replaceAll(email, maskEmail(email)));
    const before = prev && {
      lastSentAt: prev.lastSentAt,
      sendCount: prev.sendCount,
      sendWindowStart: prev.sendWindowStart,
      daySendCount: prev.daySendCount,
      dayWindowStart: prev.dayWindowStart,
    };
    const unsent = { lastSentAt: new Date(0), sendCount: 0, daySendCount: 0 };
    await TwoFactorChallenge.updateOne({ _id: id, lastSentAt: now }, { $set: before ?? unsent, $unset: { otpHash: 1 } });
    return { saved: true, delivered: false };
  }
};

/**
 * Starts a sign-in (or turning two-step sign-in on) for a user whose password was just checked. Every
 * call hands out a new token and ends the previous one. A code sent less than a minute ago that still
 * works moves to the new token instead of sending another: its wrong tries keep counting.
 */
export const startChallenge = async (user: Recipient, purpose: ChallengePurpose, { persistent = true } = {}): Promise<SendResult> => {
  if (!isMailConfigured()) return { status: 'not-sent' };
  const cfg = twoFactorConfig();
  const email = user.email as string;

  // A second round when a simultaneous request got there first.
  for (let round = 0; round < 3; round++) {
    const now = new Date();
    const token = generateTicket();
    const login = { tokenHash: hashTicket(token), tokenExpiresAt: new Date(now.getTime() + cfg.challengeTtlMs), persistent };
    const prev = (await TwoFactorChallenge.findOne({ user: user._id, purpose }).lean()) as ChallengeDoc | null;

    const allowance = allowanceFor(prev, now, cfg);
    if (!allowance.counters) {
      const moved = (await TwoFactorChallenge.findOneAndUpdate(
        { _id: prev!._id, email, otpHash: { $exists: true }, otpExpiresAt: { $gt: now }, attempts: { $lt: cfg.maxAttempts } },
        { $set: login },
        { returnDocument: 'after' },
      ).lean()) as ChallengeDoc | null;
      if (!moved) return { status: 'blocked', block: allowance.blocked };
      return { status: 'sent', fresh: false, challenge: challengeInfo(token, email, moved.lastSentAt, now, cfg) };
    }

    const { saved, delivered } = await sendCode(user, purpose, prev, allowance.counters, login, now, cfg);
    if (saved) return delivered ? { status: 'sent', fresh: true, challenge: challengeInfo(token, email, now, now, cfg) } : { status: 'not-sent' };
  }
  return { status: 'blocked', block: { code: 'OTP_COOLDOWN', wait: cfg.resendCooldownMs } };
};

/** Another code for the same challenge. `findUser` loads its owner, or null if they may not sign in now. */
export const resendChallenge = async (
  token: string,
  findUser: (id: mongoose.Types.ObjectId) => Promise<Recipient | null>,
): Promise<SendResult> => {
  const cfg = twoFactorConfig();
  const now = new Date();
  const prev = (await TwoFactorChallenge.findOne({
    tokenHash: hashTicket(token),
    tokenExpiresAt: { $gt: now },
    consumedAt: null,
  }).lean()) as ChallengeDoc | null;
  if (!prev) return { status: 'gone' };
  const user = await findUser(prev.user);
  if (!user || user.email !== prev.email) return { status: 'gone' };
  if (!isMailConfigured()) return { status: 'not-sent' };

  const allowance = allowanceFor(prev, now, cfg);
  if (!allowance.counters) return { status: 'blocked', block: allowance.blocked };

  const { saved, delivered } = await sendCode(user, prev.purpose, prev, allowance.counters, {}, now, cfg);
  if (!saved) return { status: 'blocked', block: { code: 'OTP_COOLDOWN', wait: cfg.resendCooldownMs } };
  return delivered ? { status: 'sent', fresh: true, challenge: challengeInfo(token, prev.email, now, now, cfg) } : { status: 'not-sent' };
};

/** Checks a code. `userId`: only this user's own challenge counts (turning it on, while signed in). */
export const answerChallenge = async (
  token: string,
  code: string,
  purpose: ChallengePurpose,
  userId?: string,
): Promise<AnswerResult> => {
  const cfg = twoFactorConfig();
  const now = new Date();
  const mine = { tokenHash: hashTicket(token), purpose, ...(userId && { user: userId }) };

  // Count the attempt before checking, atomically: parallel guesses can't exceed the limit.
  const doc = (await TwoFactorChallenge.findOneAndUpdate(
    { ...mine, otpHash: { $exists: true }, otpExpiresAt: { $gt: now }, attempts: { $lt: cfg.maxAttempts } },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' },
  )
    .select('+otpHash')
    .lean()) as ChallengeDoc | null;

  if (!doc) {
    const current = (await TwoFactorChallenge.findOne(mine).lean()) as ChallengeDoc | null;
    if (!current) return { status: 'gone' };
    if (current.consumedAt) return { status: 'used' };
    if (current.attempts >= cfg.maxAttempts) return { status: 'locked' };
    return { status: 'expired' };
  }

  if (!safeEqualHex(codeHash(doc._id, code), doc.otpHash!)) {
    const attemptsLeft = Math.max(0, cfg.maxAttempts - doc.attempts);
    return attemptsLeft ? { status: 'wrong', attemptsLeft } : { status: 'locked' };
  }

  // Single use: only the request that removes the code gets in. Someone who reads the emails isn't
  // flooding the inbox either, so the next sign-in needn't wait: only the daily count stays.
  const claimed = await TwoFactorChallenge.findOneAndUpdate(
    { _id: doc._id, ...mine, otpHash: doc.otpHash },
    { $set: { consumedAt: now, lastSentAt: new Date(0), sendCount: 0 }, $unset: { otpHash: 1 } },
  );
  if (!claimed) return { status: 'used' };
  return { status: 'correct', userId: doc.user, email: doc.email, persistent: doc.persistent };
};

/** After the password changed or two-step sign-in was turned off: no code that is still out works. */
export const cancelChallenges = (userId: mongoose.Types.ObjectId) => TwoFactorChallenge.deleteMany({ user: userId });
