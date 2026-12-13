import type { BusinessType, CurrentUserResponse, LoginResponse, SellerInfo, SellerStatus, User as PublicUser, UserRole } from '@shopsphere/shared';
import bcrypt from 'bcrypt';
import type { Request, Response } from 'express';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import User from '../models/User.js';
import { fail, validationError, type BeforeJson, type Reply } from '../utils/apiResponse.ts';
import { validateLogin } from '../validators/authValidator.ts';
import { pendingSignInReply } from './registrationController.ts';
import { openSession, signedInBody } from './sessionController.ts';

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

// POST /api/auth/login   body: { email, password, remember?, loginAs? }
// loginAs: 'admin' (the form's Admin option) lets only admin accounts in.
// Sets the refresh-token cookie and returns { data: { accessToken, user } }.
export const login = async (req: Request, res: Reply<LoginResponse>) => {
  const { data, errors } = validateLogin(req.body);
  if (Object.keys(errors).length) return validationError(res, errors);

  const user = await User.findOne({ email: data.email }).select('+password');

  if (!user) {
    // A sign-up that was never verified: with the right password, send them to the code page.
    const pending = await pendingSignInReply(data.email, data.password);
    if (pending?.reply) return res.status(403).json(pending.reply);
    // Otherwise spend the same bcrypt time as a real check (no discovering emails by timing).
    if (!pending) await bcrypt.compare(data.password, await getDummyHash());
    return fail(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  // Google-only accounts have no password: they fail like a wrong password.
  const passwordOk = user.password
    ? await bcrypt.compare(data.password, user.password as string)
    : await bcrypt.compare(data.password, await getDummyHash()).then(() => false);

  if (!passwordOk) {
    // Same message for unknown email and wrong password, so accounts can't be discovered.
    return fail(res, 401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  if (user.isActive === false) {
    return fail(res, 403, 'ACCOUNT_DISABLED', 'This account has been deactivated. Please contact support.');
  }

  // The password was right, so saying what kind of account this is reveals nothing new.
  if (data.loginAs === 'admin' && user.role !== 'admin') {
    return fail(res, 403, 'NOT_ADMIN', 'This account doesn’t have admin access. Choose Buyer or Seller to sign in.');
  }

  // "Keep me signed in" is on unless the form explicitly turned it off.
  const accessToken = await openSession(req, res, user, { persistent: req.body?.remember !== false });
  res.json(signedInBody('Login successful', accessToken, user));
};

// GET /api/auth/me  (protected)
export const getMe = async (req: Request, res: Reply<CurrentUserResponse>) => {
  const user = await User.findById((req as Request & { user: AuthUser }).user.id);
  if (!user) return fail(res, 404, 'USER_NOT_FOUND', 'User not found');

  res.json({ success: true, user: userResponse(user) });
};

// POST /api/auth/refresh, /logout, /logout-all and /sessions: see sessionController.ts.
