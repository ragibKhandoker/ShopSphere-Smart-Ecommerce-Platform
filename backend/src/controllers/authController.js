import bcrypt from 'bcrypt';
import User from '../models/User.js';
import { generateToken } from '../utils/token.js';
import { validateLogin } from '../validators/authValidator.js';
import { pendingSignInReply } from './registrationController.ts';

// Compared against when the email doesn't exist, so a failed login takes the same time
// whether or not the account exists (prevents discovering registered emails by timing).
let dummyHash;
const getDummyHash = async () => (dummyHash ??= await bcrypt.hash('shopsphere-dummy-password', 12));

export const sellerResponse = (seller) => ({
  shopName: seller.shopName,
  slug: seller.slug,
  businessType: seller.businessType,
  description: seller.description || '',
  status: seller.status,
  statusReason: seller.status === 'rejected' ? seller.statusReason || '' : '',
  appliedAt: seller.appliedAt,
  reviewedAt: seller.reviewedAt || null,
});

export const userResponse = (user) => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  phone: user.phone,
  avatar: user.avatar || '',
  role: user.role,
  emailVerified: user.isEmailVerified === true,
  // Shop details and review status, only for seller accounts.
  seller: user.role === 'seller' && user.seller ? sellerResponse(user.seller) : null,
  createdAt: user.createdAt,
});

const validationError = (res, errors) =>
  res.status(400).json({
    success: false,
    message: Object.values(errors)[0],
    errors,
  });

export const shopNameTaken = (res) =>
  res.status(409).json({
    success: false,
    message: 'A shop with this name already exists. Please choose another name.',
    errors: { shopName: 'A shop with this name already exists' },
  });

// POST /api/auth/register, /verify-otp and /resend-otp: see registrationController.ts.
// Sign-up creates the account only after the emailed code is verified.

// POST /api/auth/login
export const login = async (req, res) => {
  const { data, errors } = validateLogin(req.body);
  if (Object.keys(errors).length) return validationError(res, errors);

  const user = await User.findOne({ email: data.email }).select('+password');

  if (!user) {
    // A sign-up that was never verified: with the right password, send them to the code page.
    const pending = await pendingSignInReply(data.email, data.password);
    if (pending?.reply) return res.status(403).json(pending.reply);
    // Otherwise spend the same bcrypt time as a real check (no discovering emails by timing).
    if (!pending) await bcrypt.compare(data.password, await getDummyHash());
    return res.status(401).json({ success: false, message: 'Invalid email or password' });
  }

  // Google-only accounts have no password: they fail like a wrong password.
  const passwordOk = user.password
    ? await user.comparePassword(data.password)
    : await bcrypt.compare(data.password, await getDummyHash()).then(() => false);

  if (!passwordOk) {
    // Same message for unknown email and wrong password, so accounts can't be discovered.
    return res.status(401).json({ success: false, message: 'Invalid email or password' });
  }

  if (user.isActive === false) {
    return res.status(403).json({
      success: false,
      code: 'ACCOUNT_DISABLED',
      message: 'This account has been deactivated. Please contact support.',
    });
  }

  res.json({
    success: true,
    message: 'Login successful',
    token: generateToken(user._id),
    user: userResponse(user),
  });
};

// GET /api/auth/me  (protected)
export const getMe = async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });

  res.json({ success: true, user: userResponse(user) });
};

// POST /api/auth/logout  (protected)
// Auth is stateless JWT: the server keeps no session, so there is nothing to destroy here.
// The client must delete its stored token. The token itself stays valid until it expires.
export const logout = async (req, res) => {
  res.json({
    success: true,
    message: 'Logged out. Remove the token on the client; it is not revoked on the server.',
  });
};
