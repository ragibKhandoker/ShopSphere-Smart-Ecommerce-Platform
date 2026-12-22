import type { SendEmailCodeResponse, UserResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { isMailConfigured, sendMail } from '../config/mailer.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import EmailVerification from '../models/EmailVerification.ts';
import User from '../models/User.js';
import { notify } from '../services/notifications.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { generateOtp, hashOtp, otpConfig, safeEqualHex, sendAllowance, waitMessage, type SendBlock } from '../utils/otp.ts';
import { verifyEmailCodeRequest } from '../validators/accountValidator.ts';
import { confirmEmailCodeEmail } from '../views/emails/authEmails.ts';
import { emailVerifiedNotice } from '../views/notifications/index.ts';
import { userResponse } from './authController.ts';

// Confirming the email address of the signed-in user:
//
//   POST /api/v1/users/profile/email/send-code   -> a code goes to the account's current address
//   POST /api/v1/users/profile/email/verify      { code } -> the address is marked as verified
//
// Same limits as the sign-up codes (OTP_* in .env): cooldown, codes per hour, tries per code.

interface VerificationDoc {
  _id: mongoose.Types.ObjectId;
  email: string;
  otpHash?: string;
  otpExpiresAt: Date;
  attempts: number;
  lastSentAt: Date;
  sendCount: number;
  sendWindowStart: Date;
}

const currentUserId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

const tooMany = (res: Response, block: SendBlock) => {
  const retryAfter = Math.max(1, Math.ceil(block.wait / 1000));
  res.set('Retry-After', String(retryAfter));
  return fail(res, 429, block.code, waitMessage(block), { retryAfter });
};

const alreadyVerified = (res: Response) => fail(res, 409, 'EMAIL_ALREADY_VERIFIED', 'This email address is already verified');
const userNotFound = (res: Response) => fail(res, 404, 'USER_NOT_FOUND', 'User not found');

// The prefix keeps this hash from ever equalling a sign-up or password reset hash.
const codeHash = (id: string, otp: string) => hashOtp(`email:${id}`, otp);

const HOUR_MS = 60 * 60_000;

// POST /api/v1/users/profile/email/send-code
export const sendEmailCode = async (req: Request, res: Reply<SendEmailCodeResponse>) => {
  const user = await User.findById(currentUserId(req));
  if (!user) return userNotFound(res);
  if (user.isEmailVerified) return alreadyVerified(res);
  if (!isMailConfigured()) {
    return fail(res, 503, 'EMAIL_UNAVAILABLE', 'We can’t send emails right now. Please try again later.');
  }

  const cfg = otpConfig();
  const now = new Date();
  const email = user.email as string;
  const prev = (await EmailVerification.findOne({ user: user._id }).lean()) as VerificationDoc | null;

  // Counted per account, not per address: changing the email doesn't give more codes.
  const allowance = sendAllowance(prev, now, cfg);
  if (!allowance.counters) return tooMany(res, allowance.blocked);

  const id = prev?._id ?? new mongoose.Types.ObjectId();
  const otp = generateOtp();
  const fields = {
    email,
    otpHash: codeHash(id.toString(), otp),
    otpExpiresAt: new Date(now.getTime() + cfg.expiryMs),
    attempts: 0,
    lastSentAt: now,
    ...allowance.counters,
    // Kept as long as the hourly count matters.
    expiresAt: new Date(now.getTime() + HOUR_MS),
  };

  // The lastSentAt condition (and the unique user) make two simultaneous requests end with one winner.
  const cooldown = () => tooMany(res, { code: 'OTP_COOLDOWN', wait: cfg.resendCooldownMs });
  try {
    const saved = prev
      ? await EmailVerification.findOneAndUpdate({ _id: prev._id, lastSentAt: prev.lastSentAt }, { $set: fields })
      : await EmailVerification.create({ _id: id, user: user._id, ...fields });
    if (!saved) return cooldown();
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return cooldown();
    throw err;
  }

  try {
    await sendMail({
      to: email,
      ...confirmEmailCodeEmail({ name: user.name as string, otp, expiresInMinutes: Math.round(cfg.expiryMs / 60_000) }),
    });
  } catch (err) {
    console.error('[email-verification] email not sent:', (err as Error).message);
    // Nothing reached the inbox: no cooldown, but the try still counts towards the hour.
    await EmailVerification.updateOne({ _id: id, lastSentAt: now }, { $set: { lastSentAt: new Date(0) }, $unset: { otpHash: 1 } });
    return fail(res, 502, 'EMAIL_SEND_FAILED', 'We couldn’t send the email. Please try again in a moment.');
  }

  res.json({
    success: true,
    message: `We’ve sent a ${cfg.codeLength}-digit code to ${email}`,
    verification: {
      email,
      codeLength: cfg.codeLength,
      expiresIn: Math.round(cfg.expiryMs / 1000),
      resendIn: Math.ceil(cfg.resendCooldownMs / 1000),
      maxAttempts: cfg.maxAttempts,
    },
  });
};

// POST /api/v1/users/profile/email/verify   { code }
export const verifyEmailCode = async (req: Request, res: Reply<UserResponse>) => {
  const { code } = validated(req, verifyEmailCodeRequest).body;

  const user = await User.findById(currentUserId(req));
  if (!user) return userNotFound(res);
  if (user.isEmailVerified) return alreadyVerified(res);

  const cfg = otpConfig();
  const now = new Date();
  const email = user.email as string;

  // Count the attempt before checking, atomically: parallel guesses can't exceed the limit.
  // `email` is part of the search, so a code sent to an earlier address can't confirm the new one.
  const doc = (await EmailVerification.findOneAndUpdate(
    { user: user._id, email, otpHash: { $exists: true }, otpExpiresAt: { $gt: now }, attempts: { $lt: cfg.maxAttempts } },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' },
  )
    .select('+otpHash')
    .lean()) as VerificationDoc | null;

  const locked = () =>
    fail(res, 429, 'OTP_LOCKED', 'Too many incorrect attempts. Request a new code to try again.', { attemptsLeft: 0 });
  if (!doc) {
    const current = (await EmailVerification.findOne({ user: user._id, email }).lean()) as VerificationDoc | null;
    if (current && current.attempts >= cfg.maxAttempts) return locked();
    return fail(res, 400, 'OTP_EXPIRED', 'This code has expired or is no longer valid. Request a new code.');
  }

  if (!safeEqualHex(codeHash(doc._id.toString(), code), doc.otpHash!)) {
    const attemptsLeft = Math.max(0, cfg.maxAttempts - doc.attempts);
    if (!attemptsLeft) return locked();
    return fail(res, 400, 'OTP_INVALID', `Incorrect code. ${attemptsLeft} ${attemptsLeft === 1 ? 'attempt' : 'attempts'} left.`, {
      attemptsLeft,
    });
  }

  // Only if the address is still the one the code was sent to.
  const updated = await User.findOneAndUpdate(
    { _id: user._id, email },
    { $set: { isEmailVerified: true, emailVerifiedAt: now } },
    { returnDocument: 'after' },
  );
  // Single use. The row stays until it expires, so the hourly limit still holds.
  await EmailVerification.updateOne({ _id: doc._id }, { $unset: { otpHash: 1 } });
  if (!updated) return fail(res, 400, 'OTP_EXPIRED', 'Your email address was changed. Request a new code.');
  await notify(user._id, `email_verified:${now.getTime()}`, emailVerifiedNotice());

  res.json({ success: true, message: 'Email verified', user: userResponse(updated) });
};
