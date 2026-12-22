import type { IsoDate, CancelClosureResponse, ClosureCheckResponse, ClosureCodeResponse, ClosureRequestResponse, ClosureStatusResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { accountPrivacyConfig } from '../config/accountPrivacy.ts';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import User from '../models/User.js';
import {
  cancelClosure,
  closureCheck,
  closureDependencies,
  closureView,
  latestClosure,
  pendingDeletion,
  requestClosure,
  verificationFor,
  type AccountLike,
} from '../services/accountClosure.ts';
import { audit, recordAudit } from '../services/auditLog.ts';
import { answerChallenge, startChallenge } from '../services/twoFactor.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import { cancelClosureRequest, closureRequest } from '../validators/accountDataValidator.ts';
import { notAccepted, notSent } from './twoFactorController.ts';

// Closing the signed-in account (Settings → Privacy & data; docs/ACCOUNT_DATA.md):
//
//   GET  /api/v1/account/closure/dependencies   what must be settled first, and how to verify
//   POST /api/v1/account/closure/code           an emailed code (two-step sign-in on, or no password)
//   POST /api/v1/account/closure/request        the phrase, the tick, the password and/or the code
//   GET  /api/v1/account/closure/status         the latest request
//   POST /api/v1/account/closure/cancel         (not signed in) the token a refused sign-in handed out
//
// A closed account is signed out everywhere and can't sign in; it is deleted after the grace period.

type Account = InstanceType<typeof User> & AccountLike & { comparePassword(p: string): Promise<boolean> };

const me = (req: Request) => (req as Request & { user: AuthUser }).user.id;

/** The signed-in account with its password hash, or null once the refusal is sent. */
const account = async (req: Request, res: Response): Promise<Account | null> => {
  const user = (await User.findOne({ _id: me(req), deletedAt: null }).select('+password')) as Account | null;
  if (!user) {
    fail(res, 404, 'USER_NOT_FOUND', 'User not found');
    return null;
  }
  return user;
};

// GET /api/v1/account/closure/dependencies
export const getClosureDependencies = async (req: Request, res: Reply<ClosureCheckResponse>) => {
  const user = await account(req, res);
  if (!user) return;
  res.json({ success: true, ...(await closureCheck(user)) });
};

// POST /api/v1/account/closure/code
export const sendClosureCode = async (req: Request, res: Reply<ClosureCodeResponse>) => {
  const user = await account(req, res);
  if (!user) return;
  if (!verificationFor(user).emailCode) {
    return fail(res, 400, 'BAD_REQUEST', 'Your password is enough to confirm closing your account.');
  }
  const result = await startChallenge(user, 'close');
  if (result.status !== 'sent') return notSent(res, result);
  res.json({
    success: true,
    message: result.fresh
      ? `We’ve sent a ${result.challenge.codeLength}-digit code to ${result.challenge.email}`
      : `Enter the code we already sent to ${result.challenge.email}`,
    data: { challenge: result.challenge },
  });
};

// POST /api/v1/account/closure/request
export const createClosureRequest = async (req: Request, res: Reply<ClosureRequestResponse>) => {
  const body = validated(req, closureRequest).body;
  const user = await account(req, res);
  if (!user) return;

  // 1. Nothing may be left half-done: no order is ever cancelled for the user.
  const dependencies = await closureDependencies(user);
  if (dependencies.length) {
    return fail(res, 409, 'CLOSURE_BLOCKED', 'Your account can’t be closed yet. Please settle the items listed first.', { dependencies });
  }

  // 2. Proof that the owner is asking.
  const needs = verificationFor(user);
  if (needs.password) {
    if (!body.password) return validationError(res, { password: 'Enter your password' });
    if (!(await user.comparePassword(body.password))) {
      audit(req, { action: 'user.closure_requested', category: 'user', status: 'FAILED', description: 'Account closing refused: wrong password', resourceType: 'user', resourceId: user._id, metadata: { reason: 'wrong_password' } });
      return validationError(res, { password: 'Password is incorrect' });
    }
  }
  if (needs.emailCode) {
    if (!body.challengeToken || !body.code) return validationError(res, { code: 'Enter the 6-digit code from the email' });
    const answer = await answerChallenge(body.challengeToken, body.code, 'close', String(user._id));
    if (answer.status !== 'correct') return notAccepted(res, answer);
    if (answer.email !== user.email) return fail(res, 400, 'SESSION_INVALID', 'This verification is no longer valid. Request a new code.');
  }

  const result = await requestClosure(user, { reason: body.reason, reasonText: body.reasonText });
  if (!result.ok) return fail(res, 409, 'CLOSURE_PENDING', 'Your account is already scheduled for deletion.');

  const { graceDays } = accountPrivacyConfig();
  await recordAudit(
    req,
    { action: 'user.closure_requested', category: 'user', status: 'WARNING', description: `Account closed; it will be deleted in ${graceDays} ${graceDays === 1 ? 'day' : 'days'}`, actor: user, resourceType: 'user', resourceId: user._id, metadata: { reason: body.reason, graceDays } },
    { critical: true },
  );
  res.status(201).json({
    success: true,
    message: graceDays
      ? `Your account is closed and will be deleted in ${graceDays} ${graceDays === 1 ? 'day' : 'days'}. Sign in before then to keep it.`
      : 'Your account is closed and will be deleted in the next few minutes.',
    closure: closureView(result.closure),
  });
};

// GET /api/v1/account/closure/status
export const getClosureStatus = async (req: Request, res: Reply<ClosureStatusResponse>) => {
  const latest = await latestClosure(me(req));
  res.json({ success: true, closure: latest && closureView(latest), graceDays: accountPrivacyConfig().graceDays });
};

// POST /api/v1/account/closure/cancel   { restoreToken }
export const cancelClosureByToken = async (req: Request, res: Reply<CancelClosureResponse>) => {
  const { restoreToken } = validated(req, cancelClosureRequest).body;
  const result = await cancelClosure(restoreToken);
  if (!result) return fail(res, 400, 'RESTORE_TOKEN_INVALID', 'This link has expired. Sign in again to cancel the deletion.');
  // Whose account it was comes from the stored ticket, not from the request.
  audit(req, { action: 'user.closure_cancelled', category: 'user', description: 'Account closing cancelled: the account is restored', actor: { id: result.userId }, resourceType: 'user', resourceId: result.userId });
  res.json({ success: true, message: 'Your account is restored. Please sign in again.', email: result.email });
};

/**
 * Every sign-in (password, Google, two-step code) to an account that is waiting to be deleted, once the
 * identity is proven: no session, but a short-lived token for the page that offers to cancel.
 */
export const refusePendingDeletion = async (res: Response, user: InstanceType<typeof User>) => {
  const info = await pendingDeletion(user as unknown as AccountLike);
  const scheduledDeletionAt: IsoDate = new Date(info.scheduledDeletionAt).toISOString();
  return fail(res, 403, 'ACCOUNT_PENDING_DELETION', 'This account is closed and scheduled for deletion.', {
    pendingDeletion: { ...info, scheduledDeletionAt },
  });
};
