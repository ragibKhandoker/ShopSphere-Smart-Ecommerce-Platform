import crypto from 'node:crypto';
import type { ApiError, ApiErrorCode, PolicyVersionRef, RegisterResponse, VerificationInfo, VerifyEmailResponse } from '@shopsphere/shared';
import bcrypt from 'bcrypt';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { sendMail } from '../config/mailer.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import PendingRegistration from '../models/PendingRegistration.ts';
import User from '../models/User.js';
import { tellAdminsSellerApplied } from '../services/accountNotifications.ts';
import { audit } from '../services/auditLog.ts';
import { couponView } from '../services/coupons.ts';
import { checkSignUpAcceptance, recordAcceptances } from '../services/legal/acceptance.ts';
import { joinReferral } from '../services/referralRewards.ts';
import { referredFields, referrerFor } from '../services/referrals.ts';
import { shopTaken } from '../services/stores.ts';
import { welcomeNewMember } from '../services/welcome.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import {
  generateOtp,
  generateTicket,
  hashOtp,
  hashTicket,
  otpConfig,
  safeEqualHex,
  sendAllowance,
  waitMessage,
} from '../utils/otp.ts';
import { registerRequest } from '../validators/authValidator.ts';
import { resendOtpRequest, verifyOtpRequest } from '../validators/registrationValidator.ts';
import { accountExistsEmail, verificationCodeEmail } from '../views/emails/authEmails.ts';
import { shopNameTaken } from './authController.ts';
import { openSession, signedInBody } from './sessionController.ts';

// Email sign-up with a one-time code, for customers and sellers.
//
//   POST /api/v1/auth/register     form -> pending registration + code emailed      (202)
//   POST /api/v1/auth/verify-otp   email + ticket + code -> real account + session   (201)
//   POST /api/v1/auth/resend-otp   email + ticket -> new code, old one stops working (200)
//
// The User document is created only in verify-otp, so an unverified sign-up can never sign
// in or reach any customer / seller route.

const SALT_ROUNDS = 12;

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

const tooMany = (res: Response, code: ApiErrorCode, message: string, retryAfterMs: number) => {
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
const verificationInfo = (email: string, ticket: string, sentAt: Date, now: Date, cfg: Config): VerificationInfo => ({
  email,
  ticket,
  codeLength: cfg.codeLength,
  expiresIn: Math.max(0, Math.round((sentAt.getTime() + cfg.expiryMs - now.getTime()) / 1000)),
  resendIn: Math.max(0, Math.ceil((sentAt.getTime() + cfg.resendCooldownMs - now.getTime()) / 1000)),
  maxAttempts: cfg.maxAttempts,
});

/** Hash that no 6-digit code can match: used for sign-ups of emails that already have an account. */
const unguessableHash = (id: string) => hashOtp(id, crypto.randomBytes(32).toString('hex'));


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
  if (!allowance.counters) return { blocked: allowance.blocked };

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

// POST /api/v1/auth/register
// body: { name, email, password, confirmPassword, accountType: 'buyer' | 'customer' | 'seller', phone?,
//         shopName?, businessType? }   The same for buyers and sellers: without a shop name, a seller sets the shop up
// later in the Seller Center (sellerController.updateShop), and it is reviewed from then on.
export const register = async (req: Request, res: Reply<RegisterResponse>) => {
  const { body: data } = validated(req, registerRequest);

  const isSeller = data.accountType === 'seller';
  // Shop names are public (they're on every product), so saying one is taken reveals nothing.
  if (data.seller && (await shopTaken(data.seller.slug))) return shopNameTaken(res);

  // The box stands for the policies as they are published now. Nothing is required, or recorded, while none is.
  const policies = await checkSignUpAcceptance(isSeller ? 'seller' : 'customer', data.acceptedPolicies);
  if (!policies) {
    const message = 'Please read and accept the current version of our policies';
    return fail(res, 400, 'POLICY_NOT_ACCEPTED', message, { errors: { terms: message } });
  }

  const cfg = otpConfig();
  const now = new Date();
  const [existingUser, prev] = await Promise.all([
    User.findOne({ email: data.email }).select('name').lean() as Promise<{ name: string } | null>,
    PendingRegistration.findOne({ email: data.email }).lean() as Promise<Pending | null>,
  ]);

  const allowance = sendAllowance(prev, now, cfg);
  if (!allowance.counters) return tooMany(res, allowance.blocked.code, waitMessage(allowance.blocked), allowance.blocked.wait);

  // Hashed even when the email already has an account, so both replies take the same time.
  const passwordHash = await bcrypt.hash(data.password, SALT_ROUNDS);
  const ticket = generateTicket();
  const otp = generateOtp();
  const id = prev?._id ?? new mongoose.Types.ObjectId();
  const existingAccount = Boolean(existingUser);
  const role: Role = isSeller ? 'seller' : 'customer';
  // Looked up for existing accounts too, so that both replies take the same time.
  const referrer = await referrerFor(data.referralToken, data.email);

  // The role comes only from the account type chosen on the form, never from a `role` field:
  // a public sign-up is a customer or a seller (whose shop needs an admin's approval), never an admin.
  const doc = {
    _id: id,
    email: data.email,
    name: existingUser?.name ?? data.name,
    passwordHash: existingAccount ? undefined : passwordHash,
    phone: data.phone,
    role,
    seller: isSeller && !existingAccount ? data.seller : undefined,
    existingAccount,
    ...(referrer && !existingAccount && { referredBy: referrer }),
    ...(policies.length > 0 && !existingAccount && { acceptedPolicies: policies, policiesAcceptedAt: now }),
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
      return tooMany(res, 'OTP_COOLDOWN', waitMessage({ code: 'OTP_COOLDOWN', wait: cfg.resendCooldownMs }), cfg.resendCooldownMs);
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

// POST /api/v1/auth/verify-otp   body: { email, ticket, otp }
export const verifyOtp = async (req: Request, res: Reply<VerifyEmailResponse>) => {
  const { body: data } = validated(req, verifyOtpRequest);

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
    .lean()) as (Pending & { passwordHash?: string; phone: string; seller?: Record<string, unknown>; referredBy?: mongoose.Types.ObjectId; acceptedPolicies?: PolicyVersionRef[]; policiesAcceptedAt?: Date }) | null;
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
    welcomePending: true,
    ...(await referredFields(claimed.referredBy)),
    ...(claimed.role === 'seller' && claimed.seller && { seller: { ...claimed.seller, nameKey: claimed.seller.slug, status: 'pending', appliedAt: now } }),
  });
  // Already a bcrypt hash: stored as it is (see the User model's save hook).
  user.password = claimed.passwordHash;
  user.$locals.passwordHashed = true;

  try {
    await user.save();
  } catch (err) {
    const e = err as { code?: number; keyPattern?: Record<string, unknown> };
    if (e.code === 11000) {
      return e.keyPattern?.['seller.slug'] || e.keyPattern?.['seller.nameKey']
        ? fail(res, 409, 'SHOP_NAME_TAKEN', 'Your email was verified, but another seller took this shop name meanwhile. Please sign up again with a different shop name.')
        : fail(res, 409, 'ACCOUNT_EXISTS', 'An account with this email already exists. Please sign in.');
    }
    throw err;
  }

  try {
    if (claimed.acceptedPolicies?.length) await recordAcceptances(user._id, claimed.acceptedPolicies, 'registration', claimed.policiesAcceptedAt ?? now);
  } catch (err) {
    // The account exists: they are asked again after signing in rather than being marked as having agreed.
    console.error('[sign-up] policy acceptance not saved:', (err as Error).message);
  }
  // Named at sign-up already: the application is in.
  const shopName = claimed.role === 'seller' ? String(claimed.seller?.shopName ?? '') : '';
  audit(req, { action: 'user.registered', category: 'user', description: claimed.role === 'seller' ? `Seller account created: email verified${shopName && ', waiting for approval'}` : 'Account created: email verified', actor: user, resourceType: 'user', resourceId: user._id, metadata: { method: 'email', role: claimed.role } });
  if (shopName) {
    audit(req, { action: 'seller.applied', category: 'business', description: 'Applied to sell on ShopSphere', actor: user, resourceType: 'seller', resourceId: user._id, metadata: { shopName } });
    void tellAdminsSellerApplied(user._id, shopName);
  }
  const coupon = await welcomeNewMember(user);
  const referralCoupon = await joinReferral(user, req.ip);
  const accessToken = await openSession(req, res, user, { newAccount: true, method: 'sign_up' });
  res
    .status(201)
    .json(
      signedInBody(
        shopName
          ? 'Email verified. Your seller account is waiting for approval.'
          : claimed.role === 'seller'
            ? 'Email verified. Set up your shop to send it for review.'
            : 'Email verified. Your account is ready.',
        accessToken,
        user,
        { welcomeCoupon: coupon && couponView(coupon), referralCoupon: referralCoupon && couponView(referralCoupon) },
      ),
    );
};

// POST /api/v1/auth/resend-otp   body: { email, ticket }
export const resendOtp = async (req: Request, res: Reply<RegisterResponse>) => {
  const { body: data } = validated(req, resendOtpRequest);

  const prev = (await PendingRegistration.findOne({ email: data.email, ticketHash: hashTicket(data.ticket) }).lean()) as
    | Pending
    | null;
  if (!prev) return sessionInvalid(res);

  const cfg = otpConfig();
  const now = new Date();
  const result = await issueNewCode(prev, now, cfg);
  if (result.blocked) return tooMany(res, result.blocked.code, waitMessage(result.blocked), result.blocked.wait);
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

  const reply: ApiError = {
    success: false,
    code: 'EMAIL_NOT_VERIFIED',
    message,
    verification: { ...verificationInfo(email, ticket, sentAt, now, cfg), name: pending.name, role: pending.role },
  };
  return { checked: true as const, reply };
};
