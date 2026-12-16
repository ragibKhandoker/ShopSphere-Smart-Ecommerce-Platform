import type { BusinessType, CurrentUserResponse, LoginResponse, SellerInfo, SellerStatus, User as PublicUser, UserRole } from '@shopsphere/shared';
import bcrypt from 'bcrypt';
import type { Request, Response } from 'express';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import User from '../models/User.js';
import { sendSecurityAlert } from '../services/accountNotifications.ts';
import { clearAttempts, signInLockConfig, takeAttempt, type SignInTarget } from '../services/signInLock.ts';
import { fail, type BeforeJson, type Reply } from '../utils/apiResponse.ts';
import { loginRequest } from '../validators/authValidator.ts';
import { pendingSignInReply } from './registrationController.ts';
import { openSession, signedInBody } from './sessionController.ts';
import { askForCode } from './twoFactorController.ts';
import { refusePendingDeletion } from './accountClosureController.ts';

// Compared against when the email doesn't exist, so a failed login takes the same time
// whether or not the account exists (prevents discovering registered emails by timing).
let dummyHash: string | undefined;
const getDummyHash = async () => (dummyHash ??= await bcrypt.hash('shopsphere-dummy-password', 12));

/** The fields of a saved shop that sellerResponse reads. The User model is plain JS, so its choices are plain strings. */
interface SellerRecord {
  shopName: string;
  slug: string;
  businessType: string;
  description?: string | null;
  logo?: { secure_url: string } | null;
  banner?: { secure_url: string } | null;
  category?: string | null;
  location?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  status: string;
  statusReason?: string | null;
  appliedAt: Date;
  reviewedAt?: Date | null;
}

/** The fields of a saved user that userResponse reads. */
export interface UserRecord {
  _id: { toString(): string };
  name: string;
  email: string;
  phone: string;
  avatar?: string | null;
  dateOfBirth?: string | null;
  role: string;
  isEmailVerified?: boolean | null;
  twoFactorEnabled?: boolean | null;
  seller?: SellerRecord | null;
  createdAt: Date;
}

/** A saved user: the model itself, or one already read as a UserRecord. */
export type SavedUser = InstanceType<typeof User> | UserRecord;

export const sellerResponse = (seller: SellerRecord): BeforeJson<SellerInfo> => ({
  shopName: seller.shopName,
  slug: seller.slug,
  businessType: seller.businessType as BusinessType,
  description: seller.description || '',
  logo: seller.logo?.secure_url ?? '',
  banner: seller.banner?.secure_url ?? '',
  category: seller.category || '',
  location: seller.location || '',
  contactEmail: seller.contactEmail || '',
  contactPhone: seller.contactPhone || '',
  status: seller.status as SellerStatus,
  statusReason: seller.status === 'rejected' ? seller.statusReason || '' : '',
  appliedAt: seller.appliedAt,
  reviewedAt: seller.reviewedAt || null,
});

export const userResponse = (saved: SavedUser): BeforeJson<PublicUser> => {
  // The model is plain JS, so TypeScript doesn't know its field types; its schema guarantees these.
  const user = saved as UserRecord;
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    phone: user.phone,
    avatar: user.avatar || '',
    dateOfBirth: user.dateOfBirth || '',
    role: user.role as UserRole,
    emailVerified: user.isEmailVerified === true,
    twoFactorEnabled: user.twoFactorEnabled === true,
    // Shop details and review status, only for seller accounts.
    seller: user.role === 'seller' && user.seller ? sellerResponse(user.seller) : null,
    createdAt: user.createdAt,
  };
};

export const shopNameTaken = (res: Response) =>
  fail(res, 409, 'SHOP_NAME_TAKEN', 'A shop with this name already exists. Please choose another name.', {
    errors: { shopName: 'A shop with this name already exists' },
  });

// POST /api/auth/register, /verify-otp and /resend-otp: see registrationController.ts.
// Sign-up creates the account only after the emailed code is verified.

/** Sign-in is paused after too many wrong passwords. The same for emails without an account. */
const signInPaused = (res: Response, lockedUntil: Date) => {
  const { maxAttempts } = signInLockConfig();
  const retryAfter = Math.max(1, Math.ceil((lockedUntil.getTime() - Date.now()) / 1000));
  const minutes = Math.ceil(retryAfter / 60);
  res.set('Retry-After', String(retryAfter));
  return fail(
    res,
    423,
    'ACCOUNT_TEMPORARILY_LOCKED',
    `Your sign-in has been temporarily paused because of ${maxAttempts} unsuccessful password attempts. Please try again after ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`,
    { lockedUntil: lockedUntil.toISOString(), retryAfter },
  );
};

// POST /api/auth/login   body: { email, password, remember?, loginAs? }
// loginAs: 'admin' (the form's Admin option) lets only admin accounts in.
// Sets the refresh-token cookie and returns { data: { accessToken, user } }; with two-step sign-in,
// emails a code instead and returns { data: { twoFactorRequired, challenge } } (202).
// 5 wrong passwords in a row pause it for 15 minutes (services/signInLock.ts).
export const login = async (req: Request, res: Reply<LoginResponse>) => {
  const { body: data } = validated(req, loginRequest);

  const user = await User.findOne({ email: data.email }).select('+password');

  // Counted before any password is compared, so parallel guesses can't get past the limit.
  const target: SignInTarget = user ? { userId: user._id } : { email: data.email };
  const attempt = await takeAttempt(target);
  if (!attempt.allowed) return signInPaused(res, attempt.lockedUntil);

  // Same message for unknown email and wrong password, so accounts can't be discovered.
  const wrongPassword = () => {
    res.locals.wrongPassword = true; // counted by accountGuessLimiter
    return attempt.lockedUntil
      ? signInPaused(res, attempt.lockedUntil)
      : fail(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password', { attemptsLeft: attempt.attemptsLeft });
  };

  if (!user) {
    // A sign-up that was never verified: with the right password, send them to the code page.
    const pending = await pendingSignInReply(data.email, data.password);
    if (pending?.reply) {
      await clearAttempts(target);
      return res.status(403).json(pending.reply);
    }
    // Otherwise spend the same bcrypt time as a real check (no discovering emails by timing).
    if (!pending) await bcrypt.compare(data.password, await getDummyHash());
    return wrongPassword();
  }

  // Google-only accounts have no password: they fail like a wrong password.
  const passwordOk = user.password
    ? await bcrypt.compare(data.password, user.password as string)
    : await bcrypt.compare(data.password, await getDummyHash()).then(() => false);

  if (!passwordOk) {
    // Not awaited: the reply must not take longer than for an unknown email. It never throws.
    if (attempt.lockedUntil && user.isActive !== false) void sendSecurityAlert(user, 'sign_in_paused');
    return wrongPassword();
  }
  await clearAttempts(target);

  if (user.isActive === false) {
    return fail(res, 403, 'ACCOUNT_DISABLED', 'This account has been blocked. Please contact support.');
  }

  // The password was right, so saying what kind of account this is reveals nothing new.
  if (data.loginAs === 'admin' && user.role !== 'admin') {
    return fail(res, 403, 'NOT_ADMIN', 'This account doesn’t have admin access. Choose Buyer or Seller to sign in.');
  }

  if (user.twoFactorEnabled) return askForCode(res, user, { persistent: data.remember });

  if (user.deletionScheduledAt) return refusePendingDeletion(res, user);

  const accessToken = await openSession(req, res, user, { persistent: data.remember });
  res.json(signedInBody('Login successful', accessToken, user));
};

// GET /api/auth/me  (protected)
export const getMe = async (req: Request, res: Reply<CurrentUserResponse>) => {
  const user = await User.findById((req as Request & { user: AuthUser }).user.id);
  if (!user) return fail(res, 404, 'USER_NOT_FOUND', 'User not found');

  res.json({ success: true, user: userResponse(user) });
};

// POST /api/auth/refresh, /logout, /logout-all and /sessions: see sessionController.ts.
