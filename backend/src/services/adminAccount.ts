import User from '../models/User.js';
import * as fields from '../validators/commonValidator.ts';
import { revokeAllSessions } from './sessionService.ts';
import { clearAttempts } from './signInLock.ts';
import { cancelChallenges } from './twoFactor.ts';

// The store's own admin account, described by ADMIN_EMAIL / ADMIN_PASSWORD / ADMIN_NAME in the
// environment. Public sign-up can never create an admin, so the first one comes from here.
// The password is only read from the environment; the database keeps its bcrypt hash.

export type AdminAccountResult =
  | { status: 'not-configured' }
  | { status: 'invalid'; reason: string }
  | { status: 'created' | 'exists' | 'password-reset' | 'not-admin'; email: string };

/**
 * Creates the admin account when it doesn't exist yet. An existing account is left alone (its
 * password may have been changed on the site), unless `resetPassword` asks to set it again.
 */
export const ensureAdminAccount = async ({ resetPassword = false } = {}): Promise<AdminAccountResult> => {
  if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) return { status: 'not-configured' };

  const address = fields.email.safeParse(process.env.ADMIN_EMAIL);
  if (!address.success) return { status: 'invalid', reason: 'ADMIN_EMAIL is not a valid email address' };
  const email = address.data;
  const password = process.env.ADMIN_PASSWORD;
  const issues = fields.passwordIssues(password);
  if (issues.length) return { status: 'invalid', reason: `ADMIN_PASSWORD must contain ${issues.join(', ')}` };

  const existing = await User.findOne({ email }).select('+password');
  if (existing) {
    // Never promote silently: somebody else may have signed up with this address.
    if (existing.role !== 'admin') return { status: 'not-admin', email };
    if (!resetPassword) return { status: 'exists', email };
    existing.password = password;
    existing.passwordChangedAt = new Date();
    // The way back in when the inbox (or the mail server) that receives the sign-in codes is lost.
    existing.set({ twoFactorEnabled: false, twoFactorMethod: null, twoFactorEnabledAt: null });
    await existing.save();
    await revokeAllSessions(existing._id, 'password_changed');
    await cancelChallenges(existing._id);
    await clearAttempts({ userId: existing._id });
    return { status: 'password-reset', email };
  }

  try {
    // The email is not marked verified: nobody has proved they own that inbox, so it can't be
    // used to get into the account (see forgotPassword and googleAuth).
    await User.create({ name: process.env.ADMIN_NAME?.trim() || 'Store Admin', email, password, role: 'admin' });
  } catch (err) {
    // Another server instance created it at the same moment.
    if ((err as { code?: number }).code === 11000) return { status: 'exists', email };
    throw err;
  }
  return { status: 'created', email };
};
