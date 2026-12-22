import type { SignedInResponse, TwoFactorChangedResponse, TwoFactorCodeResponse, TwoFactorRequiredResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import User from '../models/User.js';
import { sendSecurityAlert } from '../services/accountNotifications.ts';
import { audit, recordAudit } from '../services/auditLog.ts';
import { answerChallenge, cancelChallenges, resendChallenge, startChallenge, type AnswerResult, type SendResult } from '../services/twoFactor.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import { waitMessage } from '../utils/otp.ts';
import { resendTwoFactorRequest, twoFactorPasswordRequest, verifyTwoFactorRequest } from '../validators/twoFactorValidator.ts';
import { userResponse } from './authController.ts';
import { openSession, signedInBody } from './sessionController.ts';
import { refusePendingDeletion } from './accountClosureController.ts';

// Optional two-step sign-in by email code (docs/TWO_FACTOR.md):
//
//   PATCH /api/v1/auth/two-factor/enable          (signed in) password -> code emailed, still off
//   POST  /api/v1/auth/two-factor/enable/verify   (signed in) code -> on
//   PATCH /api/v1/auth/two-factor/disable         (signed in) password -> off
//   POST  /api/v1/auth/two-factor/verify          token from the sign-in + code -> session
//   POST  /api/v1/auth/two-factor/resend          token -> another code, the old one stops working
//
// Signing in itself is in authController and googleAuthController: for an account with two-step sign-in
// they answer with askForCode() instead of opening a session.

type SavedAccount = InstanceType<typeof User>;

const currentUserId = (req: Request) => (req as Request & { user: AuthUser }).user.id;

const userNotFound = (res: Response) => fail(res, 404, 'USER_NOT_FOUND', 'User not found');

/** Every way a code was not sent. */
export const notSent = (res: Response, result: Exclude<SendResult, { status: 'sent' }>) => {
  if (result.status === 'blocked') {
    const retryAfter = Math.max(1, Math.ceil(result.block.wait / 1000));
    res.set('Retry-After', String(retryAfter));
    return fail(res, 429, result.block.code, waitMessage(result.block), { retryAfter });
  }
  if (result.status === 'gone') return challengeGone(res);
  return fail(res, 503, 'EMAIL_SEND_FAILED', 'We couldn’t send the verification code right now. Please try again in a few minutes.');
};

const challengeGone = (res: Response) =>
  fail(res, 400, 'SESSION_INVALID', 'This verification has expired. Please enter your password again.');

/** Every way a code was not accepted. */
export const notAccepted = (res: Response, result: Exclude<AnswerResult, { status: 'correct' }>) => {
  switch (result.status) {
    case 'wrong': {
      const { attemptsLeft } = result;
      return fail(res, 400, 'OTP_INVALID', `Incorrect code. ${attemptsLeft} ${attemptsLeft === 1 ? 'attempt' : 'attempts'} left.`, { attemptsLeft });
    }
    case 'locked':
      return fail(res, 429, 'OTP_LOCKED', 'Too many incorrect attempts. Request a new code to try again.', { attemptsLeft: 0 });
    case 'used':
      return fail(res, 400, 'OTP_USED', 'This code has already been used. Please start again.');
    case 'expired':
      return fail(res, 400, 'OTP_EXPIRED', 'This code has expired. Request a new code.');
    default:
      return challengeGone(res);
  }
};

const sentMessage = (result: Extract<SendResult, { status: 'sent' }>) =>
  result.fresh
    ? `We’ve sent a ${result.challenge.codeLength}-digit code to ${result.challenge.email}`
    : `Enter the code we already sent to ${result.challenge.email}`;

/**
 * The answer to a right password (or Google sign-in) when the account uses two-step sign-in: a code by
 * email and a challenge token. No access token and no cookie: those come from verifyTwoFactor only.
 */
export const askForCode = async (res: Reply<TwoFactorRequiredResponse>, user: SavedAccount, { persistent = true } = {}) => {
  const result = await startChallenge(user, 'login', { persistent });
  if (result.status !== 'sent') return notSent(res, result);
  return res.status(202).json({
    success: true,
    message: sentMessage(result),
    data: { twoFactorRequired: true, challenge: result.challenge },
  });
};

// POST /api/v1/auth/two-factor/verify   { challengeToken, code }
export const verifyTwoFactor = async (req: Request, res: Reply<SignedInResponse>) => {
  const { challengeToken, code } = validated(req, verifyTwoFactorRequest).body;

  // The user comes from the challenge row, never from the request.
  const result = await answerChallenge(challengeToken, code, 'login');
  if (result.status !== 'correct') {
    if (result.status === 'wrong' || result.status === 'locked') {
      audit(req, {
        action: 'auth.two_factor_failed',
        category: 'authentication',
        status: 'FAILED',
        description: result.status === 'locked' ? 'Sign-in code refused: too many wrong codes' : 'Sign-in code refused: wrong code',
        resourceType: 'session',
        metadata: { reason: result.status, ...(result.status === 'wrong' && { attemptsLeft: result.attemptsLeft }) },
      });
    }
    return notAccepted(res, result);
  }

  // What may have changed since the password was entered.
  const user = await User.findById(result.userId);
  if (!user || user.email !== result.email) return challengeGone(res);
  if (user.isActive === false) {
    return fail(res, 403, 'ACCOUNT_DISABLED', 'This account has been blocked. Please contact support.');
  }
  if (user.deletionScheduledAt) return refusePendingDeletion(res, user);

  const accessToken = await openSession(req, res, user, { persistent: result.persistent, method: 'two_factor' });
  res.json(signedInBody('Login successful', accessToken, user));
};

// POST /api/v1/auth/two-factor/resend   { challengeToken }
export const resendTwoFactor = async (req: Request, res: Reply<TwoFactorCodeResponse>) => {
  const { challengeToken } = validated(req, resendTwoFactorRequest).body;

  const result = await resendChallenge(challengeToken, async (id) => {
    const user = await User.findById(id);
    return user && user.isActive !== false ? user : null;
  });
  if (result.status !== 'sent') return notSent(res, result);

  res.json({
    success: true,
    message: `A new code is on its way to ${result.challenge.email}. Earlier codes no longer work.`,
    data: { challenge: result.challenge },
  });
};

/** The signed-in user, once their password is confirmed; otherwise the refusal has been sent. */
const withPassword = async (req: Request, res: Response): Promise<SavedAccount | null> => {
  const { currentPassword } = validated(req, twoFactorPasswordRequest).body;
  const user = await User.findById(currentUserId(req)).select('+password');
  if (!user) {
    userNotFound(res);
    return null;
  }
  if (!user.password) {
    fail(res, 403, 'PASSWORD_REQUIRED', 'You sign in with Google. Set a password for your account first.');
    return null;
  }
  // The method is added by the plain JS model, so its type is loose.
  if (!(await (user as unknown as { comparePassword(p: string): Promise<boolean> }).comparePassword(currentPassword))) {
    validationError(res, { currentPassword: 'Current password is incorrect' });
    return null;
  }
  return user;
};

// PATCH /api/v1/auth/two-factor/enable   { currentPassword }
export const enableTwoFactor = async (req: Request, res: Reply<TwoFactorCodeResponse>) => {
  const user = await withPassword(req, res);
  if (!user) return;
  if (user.twoFactorEnabled) return fail(res, 409, 'TWO_FACTOR_ALREADY_ENABLED', 'Two-step sign-in is already on.');

  const result = await startChallenge(user, 'enable');
  if (result.status !== 'sent') return notSent(res, result);
  res.json({ success: true, message: sentMessage(result), data: { challenge: result.challenge } });
};

// POST /api/v1/auth/two-factor/enable/verify   { challengeToken, code }
export const confirmTwoFactor = async (req: Request, res: Reply<TwoFactorChangedResponse>) => {
  const { challengeToken, code } = validated(req, verifyTwoFactorRequest).body;

  const result = await answerChallenge(challengeToken, code, 'enable', currentUserId(req));
  if (result.status !== 'correct') return notAccepted(res, result);

  // Only if the address is still the one the code was sent to. The code also proves they own it.
  const now = new Date();
  const user = await User.findOneAndUpdate(
    { _id: result.userId, email: result.email },
    [
      {
        $set: {
          twoFactorEnabled: true,
          twoFactorMethod: 'email',
          twoFactorEnabledAt: now,
          isEmailVerified: true,
          emailVerifiedAt: { $ifNull: ['$emailVerifiedAt', now] },
          updatedAt: now,
        },
      },
    ],
    { returnDocument: 'after', updatePipeline: true },
  );
  if (!user) return challengeGone(res);

  await recordAudit(req, { action: 'auth.two_factor_enabled', category: 'security', description: 'Two-step sign-in turned on', actor: user, resourceType: 'user', resourceId: user._id }, { critical: true });
  await sendSecurityAlert(user, 'two_factor_enabled', { at: now });
  res.json({ success: true, message: 'Two-step sign-in is on', user: userResponse(user) });
};

// PATCH /api/v1/auth/two-factor/disable   { currentPassword }
export const disableTwoFactor = async (req: Request, res: Reply<TwoFactorChangedResponse>) => {
  const confirmed = await withPassword(req, res);
  if (!confirmed) return;

  const user = await User.findOneAndUpdate(
    { _id: confirmed._id, twoFactorEnabled: true },
    { $set: { twoFactorEnabled: false, twoFactorMethod: null, twoFactorEnabledAt: null } },
    { returnDocument: 'after' },
  );
  if (!user) return fail(res, 409, 'TWO_FACTOR_NOT_ENABLED', 'Two-step sign-in is already off.');

  await cancelChallenges(user._id);
  await recordAudit(req, { action: 'auth.two_factor_disabled', category: 'security', status: 'WARNING', description: 'Two-step sign-in turned off', actor: user, resourceType: 'user', resourceId: user._id }, { critical: true });
  await sendSecurityAlert(user, 'two_factor_disabled');
  res.json({ success: true, message: 'Two-step sign-in is off', user: userResponse(user) });
};
