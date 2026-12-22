import crypto from 'node:crypto';
import type { ApiMessage, EmailCodeInfo, ForgotPasswordResponse, VerifyResetCodeResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { isMailConfigured, sendMail } from '../config/mailer.ts';
import { forgetGuesses } from '../middleware/rateLimitMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import PasswordReset from '../models/PasswordReset.ts';
import User from '../models/User.js';
import { sendSecurityAlert } from '../services/accountNotifications.ts';
import { audit, recordAudit } from '../services/auditLog.ts';
import { revokeAllSessions } from '../services/sessionService.ts';
import { clearAttempts } from '../services/signInLock.ts';
import { cancelChallenges } from '../services/twoFactor.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import {
  generateOtp,
  generateTicket,
  hashOtp,
  hashTicket,
  passwordResetConfig,
  safeEqualHex,
  sendAllowance,
  waitMessage,
  type SendBlock,
} from '../utils/otp.ts';
import { forgotPasswordRequest, resetPasswordRequest, verifyResetCodeRequest } from '../validators/passwordResetValidator.ts';
import { passwordResetCodeEmail } from '../views/emails/authEmails.ts';

// Forgot password, in three steps:
//
//   POST /api/v1/auth/forgot-password    { email }                      -> code emailed (always 200)
//   POST /api/v1/auth/verify-reset-code  { email, code }                -> one-time reset token
//   POST /api/v1/auth/reset-password     { resetToken, newPassword, confirmPassword }
//
// Asking again for the same email is the "resend": it replaces the code (the old one stops
// working), within a 60 s cooldown and a cap per hour.
//
// Account discovery: the first two steps answer exactly the same for an email without an
// account (a decoy request whose code can never match), and the email is sent in the background
// so response times don't differ either.

type Config = ReturnType<typeof passwordResetConfig>;

/** The fields of a reset request these handlers read. */
interface ResetDoc {
  _id: mongoose.Types.ObjectId;
  email: string;
  user: mongoose.Types.ObjectId | null;
  otpHash?: string;
  otpExpiresAt: Date;
  attempts: number;
  lastSentAt: Date;
  sendCount: number;
  sendWindowStart: Date;
  verifiedAt: Date | null;
  resetTokenExpiresAt: Date | null;
  usedAt: Date | null;
  expiresAt: Date;
}

const GENERIC_SENT = 'If an account exists with this email, a password reset code has been sent.';

const tooMany = (res: Response, block: SendBlock) => {
  const retryAfter = Math.max(1, Math.ceil(block.wait / 1000));
  res.set('Retry-After', String(retryAfter));
  return fail(res, 429, block.code, waitMessage(block), { retryAfter });
};

// The HMAC is bound to the row, with a prefix so a reset hash can never equal a sign-up hash.
const codeHash = (id: string, otp: string) => hashOtp(`reset:${id}`, otp);
// For decoy rows: a hash no 6-digit code can produce.
const unguessableHash = (id: string) => codeHash(id, crypto.randomBytes(32).toString('hex'));

/** What the code page needs. Relative times, so countdowns are right whatever the browser's clock. */
const verificationInfo = (email: string, sentAt: Date, now: Date, cfg: Config): EmailCodeInfo => ({
  email,
  codeLength: cfg.codeLength,
  expiresIn: Math.max(0, Math.round((sentAt.getTime() + cfg.expiryMs - now.getTime()) / 1000)),
  resendIn: Math.max(0, Math.ceil((sentAt.getTime() + cfg.resendCooldownMs - now.getTime()) / 1000)),
  maxAttempts: cfg.maxAttempts,
});

/** Sends without holding the response; a failure is logged (never the code) and the send given back. */
const sendInBackground = (message: Parameters<typeof sendMail>[0], onFailure?: () => Promise<unknown>) => {
  sendMail(message).catch(async (err: Error) => {
    console.error('[password-reset] email not sent:', err.message);
    await onFailure?.().catch(() => {});
  });
};

// POST /api/v1/auth/forgot-password   { email }
export const forgotPassword = async (req: Request, res: Reply<ForgotPasswordResponse>) => {
  const { body: data } = validated(req, forgotPasswordRequest);

  // Same for every email, so it reveals nothing about accounts.
  if (!isMailConfigured()) {
    return fail(res, 503, 'EMAIL_UNAVAILABLE', 'Password reset by email isn’t available right now. Please try again later.');
  }

  const cfg = passwordResetConfig();
  const now = new Date();
  const [user, prev] = await Promise.all([
    User.findOne({ email: data.email }).select('_id name isActive role isEmailVerified').lean(),
    PasswordReset.findOne({ email: data.email }).lean() as Promise<ResetDoc | null>,
  ]);
  // Deactivated accounts get the decoy treatment too, and so do admins whose address was never
  // verified (e.g. ADMIN_EMAIL): the code could reach a stranger's inbox. They reset with
  // `npm run create-admin -- --reset-password`.
  const unverifiedAdmin = user?.role === 'admin' && !user.isEmailVerified;
  const account = user && user.isActive !== false && !unverifiedAdmin ? user : null;

  const allowance = sendAllowance(prev, now, cfg);
  if (!allowance.counters) return tooMany(res, allowance.blocked);

  const id = prev?._id ?? new mongoose.Types.ObjectId();
  const otp = generateOtp();
  const fields = {
    email: data.email,
    user: account?._id ?? null,
    otpHash: account ? codeHash(id.toString(), otp) : unguessableHash(id.toString()),
    otpExpiresAt: new Date(now.getTime() + cfg.expiryMs),
    attempts: 0,
    lastSentAt: now,
    ...allowance.counters,
    verifiedAt: null,
    resetTokenExpiresAt: null,
    usedAt: null,
    expiresAt: new Date(now.getTime() + cfg.pendingTtlMs),
  };

  // A new code replaces the old one (and any unused reset token). The lastSentAt condition makes
  // two simultaneous requests end with one winner.
  try {
    const saved = prev
      ? await PasswordReset.findOneAndUpdate(
          { _id: prev._id, lastSentAt: prev.lastSentAt },
          { $set: fields, $unset: { resetTokenHash: 1 } },
        )
      : await PasswordReset.create({ _id: id, ...fields });
    if (!saved) return tooMany(res, { code: 'OTP_COOLDOWN', wait: cfg.resendCooldownMs });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return tooMany(res, { code: 'OTP_COOLDOWN', wait: cfg.resendCooldownMs });
    throw err;
  }

  // Only for a real account, and without saying anything in the reply: the log is for admins and the owner.
  if (account) {
    audit(req, { action: 'auth.password_reset_requested', category: 'authentication', description: 'Password reset code requested', actor: { _id: account._id, name: account.name as string, email: data.email }, resourceType: 'user', resourceId: account._id });
  }

  if (account) {
    sendInBackground(
      { to: data.email, ...passwordResetCodeEmail({ name: account.name as string, otp, expiresInMinutes: Math.round(cfg.expiryMs / 60_000) }) },
      // Nothing reached the inbox: let them ask again straight away.
      () =>
        PasswordReset.updateOne(
          { _id: id, lastSentAt: now },
          prev
            ? { $set: { lastSentAt: prev.lastSentAt, sendCount: prev.sendCount, sendWindowStart: prev.sendWindowStart } }
            : { $set: { lastSentAt: new Date(0) } },
        ),
    );
  }

  res.json({ success: true, message: GENERIC_SENT, verification: verificationInfo(data.email, now, now, cfg) });
};

// POST /api/v1/auth/verify-reset-code   { email, code }
export const verifyResetCode = async (req: Request, res: Reply<VerifyResetCodeResponse>) => {
  const { body: data } = validated(req, verifyResetCodeRequest);

  const cfg = passwordResetConfig();
  const now = new Date();

  // Count the attempt before checking, atomically: parallel guesses can't exceed the limit.
  const request = (await PasswordReset.findOneAndUpdate(
    { email: data.email, otpHash: { $exists: true }, verifiedAt: null, otpExpiresAt: { $gt: now }, attempts: { $lt: cfg.maxAttempts } },
    { $inc: { attempts: 1 } },
    { returnDocument: 'after' },
  )
    .select('+otpHash')
    .lean()) as ResetDoc | null;

  if (!request) {
    const current = (await PasswordReset.findOne({ email: data.email }).lean()) as ResetDoc | null;
    if (current?.verifiedAt) return fail(res, 400, 'OTP_USED', 'This code has already been used. Request a new code if you need one.');
    if (current && current.attempts >= cfg.maxAttempts) {
      return fail(res, 429, 'OTP_LOCKED', 'Too many incorrect attempts. Request a new code to try again.', { attemptsLeft: 0 });
    }
    return fail(res, 400, 'OTP_EXPIRED', 'This code has expired or is no longer valid. Request a new code.');
  }

  const id = request._id.toString();
  const matches = Boolean(request.user && request.otpHash) && safeEqualHex(codeHash(id, data.code), request.otpHash!);
  if (!matches) {
    const attemptsLeft = Math.max(0, cfg.maxAttempts - request.attempts);
    if (attemptsLeft > 0) {
      return fail(res, 400, 'OTP_INVALID', `Incorrect code. ${attemptsLeft} ${attemptsLeft === 1 ? 'attempt' : 'attempts'} left.`, { attemptsLeft });
    }
    // Out of attempts: the code is void, a new one must be requested.
    await PasswordReset.updateOne({ _id: request._id }, { $unset: { otpHash: 1 } });
    return fail(res, 429, 'OTP_LOCKED', 'Incorrect code. Too many incorrect attempts: request a new code to try again.', { attemptsLeft: 0 });
  }

  // Single use: the code is removed in the same update that issues the reset token, and only
  // if it is still there (a double submit gets OTP_USED).
  const resetToken = generateTicket();
  const tokenExpiresAt = new Date(now.getTime() + cfg.tokenTtlMs);
  const claimed = await PasswordReset.findOneAndUpdate(
    { _id: request._id, otpHash: request.otpHash, verifiedAt: null },
    {
      $set: {
        verifiedAt: now,
        resetTokenHash: hashTicket(resetToken),
        resetTokenExpiresAt: tokenExpiresAt,
        expiresAt: new Date(Math.max(request.expiresAt.getTime(), tokenExpiresAt.getTime() + 60 * 60_000)),
      },
      $unset: { otpHash: 1 },
    },
  );
  if (!claimed) return fail(res, 400, 'OTP_USED', 'This code has already been used. Request a new code if you need one.');

  res.json({
    success: true,
    message: 'Verification successful',
    data: { resetToken, expiresIn: Math.round(cfg.tokenTtlMs / 1000) },
  });
};

// POST /api/v1/auth/reset-password   { resetToken, newPassword, confirmPassword }
export const resetPassword = async (req: Request, res: Reply<ApiMessage>) => {
  // Checked before the token is spent, so a typo doesn't cost the user their reset.
  const { body: data } = validated(req, resetPasswordRequest);
  const invalidToken = () => fail(res, 400, 'RESET_TOKEN_INVALID', 'This reset link is not valid. Please request a new code.');

  const now = new Date();
  const tokenHash = hashTicket(data.resetToken);
  const claimed = (await PasswordReset.findOneAndUpdate(
    { resetTokenHash: tokenHash, usedAt: null, resetTokenExpiresAt: { $gt: now }, user: { $ne: null } },
    { $set: { usedAt: now } },
  ).lean()) as ResetDoc | null;

  if (!claimed) {
    const doc = (await PasswordReset.findOne({ resetTokenHash: tokenHash }).lean()) as ResetDoc | null;
    if (!doc) return invalidToken();
    if (doc.usedAt) return fail(res, 400, 'RESET_TOKEN_USED', 'This reset has already been used. Request a new code if you need to reset again.');
    return fail(res, 400, 'RESET_TOKEN_EXPIRED', 'Your reset session has expired. Please request a new code.');
  }

  const user = await User.findById(claimed.user).select('+password +lockedUntil');
  if (!user || user.isActive === false) return invalidToken();
  const wasLocked = Boolean(user.lockedUntil && (user.lockedUntil as Date).getTime() > now.getTime());

  // The User model's pre-save hook hashes it with bcrypt.
  user.password = data.newPassword;
  user.passwordChangedAt = now;
  // Receiving the code proves the inbox belongs to them.
  if (!user.isEmailVerified) {
    user.isEmailVerified = true;
    user.emailVerifiedAt = now;
  }
  await user.save();

  // Every other reset request of this user is void, and every device is signed out. So is a sign-in with
  // the old password that is waiting for its code; two-step sign-in itself stays on.
  await Promise.all([
    PasswordReset.deleteMany({ user: user._id, _id: { $ne: claimed._id } }),
    PasswordReset.updateOne({ _id: claimed._id }, { $unset: { otpHash: 1 } }),
    revokeAllSessions(user._id, 'password_reset'),
    cancelChallenges(user._id),
    // They proved the inbox is theirs, so a pause (perhaps caused by someone else) ends.
    clearAttempts({ userId: user._id }),
    forgetGuesses(req, claimed.email),
  ]);

  await recordAudit(
    req,
    { action: 'auth.password_reset_completed', category: 'authentication', description: 'Password reset with an emailed code; every device was signed out', actor: user, resourceType: 'user', resourceId: user._id },
    { critical: true },
  );
  if (wasLocked) {
    audit(req, { action: 'auth.account_unlocked', category: 'authentication', description: 'Paused sign-in ended by a password reset', actor: user, resourceType: 'user', resourceId: user._id, metadata: { by: 'password_reset' } });
  }
  await sendSecurityAlert(user, 'password_reset', { at: now });

  res.json({ success: true, message: 'Password has been reset successfully.' });
};
