import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { sendMail } from '../config/mailer.ts';
import PendingRegistration from '../models/PendingRegistration.ts';
import User from '../models/User.js';
import { generateOtp, generateTicket, hashOtp, hashTicket, otpConfig, safeEqualHex } from '../utils/otp.ts';
import { generateToken } from '../utils/token.js';
import { validateRegister } from '../validators/authValidator.js';
import { validateResendOtp, validateVerifyOtp } from '../validators/registrationValidator.ts';
import { accountExistsEmail, verificationCodeEmail } from '../views/emails/authEmails.ts';
import { shopNameTaken, userResponse } from './authController.js';

// Email sign-up with a one-time code, for customers and sellers.
//
//   POST /api/auth/register     form -> pending registration + code emailed      (202)
//   POST /api/auth/verify-otp   email + ticket + code -> real account + JWT       (201)
//   POST /api/auth/resend-otp   email + ticket -> new code, old one stops working (200)
//
// The User document is created only in verify-otp, so an unverified sign-up can never sign
// in or reach any customer / seller route.

const SALT_ROUNDS = 12;
const HOUR_MS = 60 * 60_000;

type Config = ReturnType<typeof otpConfig>;
type Role = 'customer' | 'seller';

/** The fields of a pending registration these handlers read. */
interface Pending {
  _id: mongoose.Types.ObjectId;
  email: string;
  name: string;
  role: Role;
  existingAccount: boolean;
  lastSentAt: Date;
  sendCount: number;
  sendWindowStart: Date;
  attempts: number;
}

const fail = (res: Response, status: number, code: string, message: string, extra: Record<string, unknown> = {}) =>
  res.status(status).json({ success: false, code, message, ...extra });

const validationError = (res: Response, errors: Record<string, string>) =>
  res.status(400).json({ success: false, code: 'VALIDATION_ERROR', message: Object.values(errors)[0], errors });

const tooMany = (res: Response, code: string, message: string, retryAfterMs: number) => {
  const retryAfter = Math.max(1, Math.ceil(retryAfterMs / 1000));
  res.set('Retry-After', String(retryAfter));
  return fail(res, 429, code, message, { retryAfter });
};

const sessionInvalid = (res: Response) =>
  fail(res, 400, 'SESSION_INVALID', 'This verification session has expired. Please sign up again.');

/**
 * What the browser needs to show the code page. Times are relative (seconds from now), so the
 * countdowns are right even if the visitor's clock is off.
 */
const verificationInfo = (email: string, ticket: string, sentAt: Date, now: Date, cfg: Config) => ({
  email,
  ticket,
  codeLength: cfg.codeLength,
  expiresIn: Math.max(0, Math.round((sentAt.getTime() + cfg.expiryMs - now.getTime()) / 1000)),
  resendIn: Math.max(0, Math.ceil((sentAt.getTime() + cfg.resendCooldownMs - now.getTime()) / 1000)),
  maxAttempts: cfg.maxAttempts,
});

/** Hash that no 6-digit code can match: used for sign-ups of emails that already have an account. */
const unguessableHash = (id: string) => hashOtp(id, crypto.randomBytes(32).toString('hex'));

/** Checks the per-email limits. Returns the new send counters, or how long to wait. */
const sendAllowance = (prev: Pending | null, now: Date, cfg: Config) => {
  if (prev) {
    const sinceLast = now.getTime() - prev.lastSentAt.getTime();
    if (sinceLast < cfg.resendCooldownMs) {
      return { wait: cfg.resendCooldownMs - sinceLast, code: 'OTP_COOLDOWN' as const };
    }
    const windowAge = now.getTime() - prev.sendWindowStart.getTime();
    if (windowAge < HOUR_MS) {
      if (prev.sendCount >= cfg.maxSendsPerHour) return { wait: HOUR_MS - windowAge, code: 'OTP_LIMIT' as const };
      return { counters: { sendCount: prev.sendCount + 1, sendWindowStart: prev.sendWindowStart } };
    }
  }
  return { counters: { sendCount: 1, sendWindowStart: now } };
};

const waitMessage = (code: 'OTP_COOLDOWN' | 'OTP_LIMIT', waitMs: number) =>
  code === 'OTP_COOLDOWN'
    ? `A code was just sent. You can request a new one in ${Math.ceil(waitMs / 1000)} seconds.`
    : `Too many codes requested for this email. Please try again in ${Math.ceil(waitMs / 60_000)} minutes.`;

/** Emails the code, or the "you already have an account" notice. Throws if SMTP fails. */
const deliver = async (p: Pick<Pending, 'email' | 'name' | 'role' | 'existingAccount'>, otp: string, cfg: Config) => {
  const message = p.existingAccount
    ? accountExistsEmail({ name: p.name })
    : verificationCodeEmail({ name: p.name, otp, role: p.role, expiresInMinutes: Math.round(cfg.expiryMs / 60_000) });
  await sendMail({ to: p.email, ...message });
};

const emailFailed = (res: Response, err: unknown) => {
  console.error('[sign-up] verification email not sent:', (err as Error).message);
  return fail(
    res,
    503,
    'EMAIL_SEND_FAILED',
    'We couldn’t send the verification email right now. Please try again in a few minutes.',
  );
};

/**
 * Replaces the current code with a new one and emails it (resend, and sign-in before verifying).
 * Only one request can win the swap, so two quick clicks never send two codes.
 */
const issueNewCode = async (prev: Pending, now: Date, cfg: Config, extraSet: Record<string, unknown> = {}) => {
  const allowance = sendAllowance(prev, now, cfg);
  if (!allowance.counters) return { blocked: allowance };

  const id = prev._id.toString();
  const otp = generateOtp();
  const updated = await PendingRegistration.findOneAndUpdate(
    { _id: prev._id, lastSentAt: prev.lastSentAt },
    {
      $set: {
        ...extraSet,
        otpHash: prev.existingAccount ? unguessableHash(id) : hashOtp(id, otp),
        otpExpiresAt: new Date(now.getTime() + cfg.expiryMs),
        attempts: 0,
        lastSentAt: now,
        ...allowance.counters,
        expiresAt: new Date(now.getTime() + cfg.pendingTtlMs),
      },
    },
    { returnDocument: 'after' },
  );
  // Another request sent a code a moment ago.
  if (!updated) return { blocked: { wait: cfg.resendCooldownMs, code: 'OTP_COOLDOWN' as const } };

  try {
    await deliver(prev, otp, cfg);
  } catch (err) {
    // Nothing reached the inbox: give the send back so the user can retry straight away.
    await PendingRegistration.updateOne(
      { _id: prev._id, lastSentAt: now },
      { $set: { lastSentAt: prev.lastSentAt, sendCount: prev.sendCount, sendWindowStart: prev.sendWindowStart } },
    );
    return { error: err };
  }
  return { sentAt: now };
};

// POST /api/auth/register
// body: { name, email, password, confirmPassword, accountType: 'buyer' | 'customer' | 'seller', phone?,
//         shopName?, businessType? }
export const register = async (req: Request, res: Response) => {
  const { data, errors } = validateRegister(req.body) as {
    data: {
      name: string;
      email: string;
      password: string;
      phone: string;
      accountType: 'buyer' | 'seller';
      seller?: { shopName: string; slug: string; businessType: string };
    };
    errors: Record<string, string>;
  };
  if (Object.keys(errors).length) return validationError(res, errors);

  const isSeller = data.accountType === 'seller';
  // Shop names are public (they're on every product), so saying one is taken reveals nothing.
  if (isSeller && (await User.exists({ 'seller.slug': data.seller!.slug }))) return shopNameTaken(res);

  const cfg = otpConfig();
  const now = new Date();
  const [existingUser, prev] = await Promise.all([
    User.findOne({ email: data.email }).select('name').lean() as Promise<{ name: string } | null>,
    PendingRegistration.findOne({ email: data.email }).lean() as Promise<Pending | null>,
  ]);

  const allowance = sendAllowance(prev, now, cfg);
  if (!allowance.counters) return tooMany(res, allowance.code, waitMessage(allowance.code, allowance.wait), allowance.wait);

  // Hashed even when the email already has an account, so both replies take the same time.
  const passwordHash = await bcrypt.hash(data.password, SALT_ROUNDS);
  const ticket = generateTicket();
  const otp = generateOtp();
  const id = prev?._id ?? new mongoose.Types.ObjectId();
  const existingAccount = Boolean(existingUser);
  const role: Role = isSeller ? 'seller' : 'customer';

  // The role comes only from the account type chosen on the form, never from a `role` field:
  // a public sign-up is a customer or a seller (pending admin approval), never an admin.
  const doc = {
    _id: id,
    email: data.email,
    name: existingUser?.name ?? data.name,
    passwordHash: existingAccount ? undefined : passwordHash,
    phone: data.phone,
    role,
    seller: isSeller && !existingAccount ? data.seller : undefined,
    existingAccount,
    ticketHash: hashTicket(ticket),
    otpHash: existingAccount ? unguessableHash(id.toString()) : hashOtp(id.toString(), otp),
    otpExpiresAt: new Date(now.getTime() + cfg.expiryMs),
    attempts: 0,
    lastSentAt: now,
    ...allowance.counters,
    expiresAt: new Date(now.getTime() + cfg.pendingTtlMs),
  };

  // Signing up again replaces the earlier attempt (new ticket, new code); the email's send
  // counters carry over. The conditions make two simultaneous sign-ups end in one winner.
  try {
    const saved = prev
      ? await PendingRegistration.findOneAndReplace({ _id: prev._id, lastSentAt: prev.lastSentAt }, doc)
      : await PendingRegistration.create(doc);
    if (!saved) throw Object.assign(new Error('race'), { code: 11000 });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) {
      return tooMany(res, 'OTP_COOLDOWN', waitMessage('OTP_COOLDOWN', cfg.resendCooldownMs), cfg.resendCooldownMs);
    }
    throw err;
  }

  try {
    await deliver({ email: data.email, name: doc.name, role, existingAccount }, otp, cfg);
  } catch (err) {
    await PendingRegistration.deleteOne({ _id: id, ticketHash: doc.ticketHash });
    return emailFailed(res, err);
  }

  // The same reply whether or not the email already has an account (no account discovery).
  res.status(202).json({
    success: true,
    message: `We’ve sent a 6-digit code to ${data.email}. Enter it to verify your email.`,
    verification: verificationInfo(data.email, ticket, now, now, cfg),
  });
};

// POST /api/auth/verify-otp   body: { email, ticket, otp }
export const verifyOtp = async (req: Request, res: Response) => {
  const { data, errors } = validateVerifyOtp(req.body);
  if (Object.keys(errors).length) {
    return errors.ticket && !errors.otp ? sessionInvalid(res) : validationError(res, errors);
  }

  const cfg = otpConfig();
  const now = new Date();
  const ticketHash = hashTicket(data.ticket);

  // Count the attempt before checking the code, atomically, so parallel guesses can't get
  // more than maxAttempts tries at one code.
  const pending = (await PendingRegistration.findOneAndUpdate(
    { email: data.email, ticketHash, otpExpiresAt: { $gt: now }, attempts: { $lt: cfg.maxAttempts } },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' },
  )
    .select('+otpHash')
    .lean()) as (Pending & { otpHash?: string }) | null;

  if (!pending) {
    const current = (await PendingRegistration.findOne({ email: data.email, ticketHash }).lean()) as Pending | null;
    if (!current) return sessionInvalid(res);
    if (current.attempts >= cfg.maxAttempts) {
      return fail(res, 429, 'OTP_LOCKED', 'Too many incorrect attempts. Request a new code to try again.', {
        attemptsLeft: 0,
      });
    }
    return fail(res, 400, 'OTP_EXPIRED', 'This code has expired. Request a new code.');
  }

  const matches = Boolean(pending.otpHash) && safeEqualHex(hashOtp(pending._id.toString(), data.otp), pending.otpHash!);
  if (!matches) {
    const attemptsLeft = Math.max(0, cfg.maxAttempts - pending.attempts);
    return attemptsLeft > 0
      ? fail(res, 400, 'OTP_INVALID', `Incorrect code. ${attemptsLeft} ${attemptsLeft === 1 ? 'attempt' : 'attempts'} left.`, {
          attemptsLeft,
        })
      : fail(res, 429, 'OTP_LOCKED', 'Incorrect code. Too many incorrect attempts: request a new code to try again.', {
          attemptsLeft: 0,
        });
  }

  // Single use: whichever request deletes the row first gets the account. A second request
  // with the same code (double click, replay) finds nothing.
  const claimed = (await PendingRegistration.findOneAndDelete({ _id: pending._id, otpHash: pending.otpHash })
    .select('+passwordHash')
    .lean()) as (Pending & { passwordHash?: string; phone: string; seller?: Record<string, unknown> }) | null;
  if (!claimed?.passwordHash) {
    return fail(res, 400, 'OTP_USED', 'This code has already been used. If your account isn’t ready, sign up again.');
  }

  const user = new User({
    name: claimed.name,
    email: claimed.email,
    phone: claimed.phone,
    role: claimed.role,
    isEmailVerified: true,
    emailVerifiedAt: now,
    isActive: true,
    ...(claimed.role === 'seller' && claimed.seller && { seller: { ...claimed.seller, status: 'pending', appliedAt: now } }),
  });
  // Already a bcrypt hash: stored as it is (see the User model's save hook).
  user.password = claimed.passwordHash;
  user.$locals.passwordHashed = true;

  try {
    await user.save();
  } catch (err) {
    const e = err as { code?: number; keyPattern?: Record<string, unknown> };
    if (e.code === 11000) {
      return e.keyPattern?.['seller.slug']
        ? fail(res, 409, 'SHOP_NAME_TAKEN', 'Your email was verified, but another seller took this shop name meanwhile. Please sign up again with a different shop name.')
        : fail(res, 409, 'ACCOUNT_EXISTS', 'An account with this email already exists. Please sign in.');
    }
    throw err;
  }

  res.status(201).json({
    success: true,
    message: claimed.role === 'seller' ? 'Email verified. Your seller account is waiting for approval.' : 'Email verified. Your account is ready.',
    token: generateToken(user._id),
    user: userResponse(user),
  });
};

// POST /api/auth/resend-otp   body: { email, ticket }
export const resendOtp = async (req: Request, res: Response) => {
  const { data, errors } = validateResendOtp(req.body);
  if (Object.keys(errors).length) return errors.ticket ? sessionInvalid(res) : validationError(res, errors);

  const prev = (await PendingRegistration.findOne({ email: data.email, ticketHash: hashTicket(data.ticket) }).lean()) as
    | Pending
    | null;
  if (!prev) return sessionInvalid(res);

  const cfg = otpConfig();
  const now = new Date();
  const result = await issueNewCode(prev, now, cfg);
  if (result.blocked) return tooMany(res, result.blocked.code, waitMessage(result.blocked.code, result.blocked.wait), result.blocked.wait);
  if (result.error) return emailFailed(res, result.error);

  res.json({
    success: true,
    message: `A new code is on its way to ${prev.email}. Earlier codes no longer work.`,
    verification: verificationInfo(prev.email, data.ticket, now, now, cfg),
  });
};

/**
 * Sign-in with the email and password of a sign-up that was never verified.
 * Returns null when there is no such sign-up (the caller then answers "invalid email or
 * password" as usual), or the 403 reply that sends the user to the code page. Exactly one
 * bcrypt comparison is made when a sign-up exists, so the timing matches a normal sign-in.
 */
export const pendingSignInReply = async (email: string, password: string) => {
  const pending = (await PendingRegistration.findOne({ email, existingAccount: false })
    .select('+passwordHash')
    .lean()) as (Pending & { passwordHash?: string }) | null;
  if (!pending?.passwordHash) return null;
  if (!(await bcrypt.compare(password, pending.passwordHash))) return { checked: true as const };

  // The password proves it's them: hand this browser a fresh ticket (the old one stops working)
  // and send a new code when the limits allow; otherwise the last code is still usable.
  const cfg = otpConfig();
  const now = new Date();
  const ticket = generateTicket();
  const sent = await issueNewCode(pending, now, cfg, { ticketHash: hashTicket(ticket) });

  let sentAt = now;
  let message = `Your email isn’t verified yet. We’ve sent a new 6-digit code to ${email}.`;
  if (!sent.sentAt) {
    // No new code: keep the existing one, just move it to the new ticket.
    await PendingRegistration.updateOne({ _id: pending._id }, { $set: { ticketHash: hashTicket(ticket) } });
    sentAt = pending.lastSentAt;
    message = sent.error
      ? 'Your email isn’t verified yet, and we couldn’t send a new code just now. Use “Resend code” in a moment.'
      : `Your email isn’t verified yet. Enter the code we sent to ${email}.`;
  }

  return {
    checked: true as const,
    reply: {
      success: false,
      code: 'EMAIL_NOT_VERIFIED',
      message,
      verification: { ...verificationInfo(email, ticket, sentAt, now, cfg), name: pending.name, role: pending.role },
    },
  };
};
