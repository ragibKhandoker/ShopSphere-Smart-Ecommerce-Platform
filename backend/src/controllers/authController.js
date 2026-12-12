import bcrypt from 'bcrypt';
import User from '../models/User.js';
import { validateLogin } from '../validators/authValidator.js';
import { pendingSignInReply } from './registrationController.ts';
import { openSession, signedInBody } from './sessionController.ts';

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
  dateOfBirth: user.dateOfBirth || '',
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

// POST /api/auth/login   body: { email, password, remember?, loginAs? }
// loginAs: 'admin' (the form's Admin option) lets only admin accounts in.
// Sets the refresh-token cookie and returns { data: { accessToken, user } }.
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

  // The password was right, so saying what kind of account this is reveals nothing new.
  if (data.loginAs === 'admin' && user.role !== 'admin') {
    return res.status(403).json({
      success: false,
      code: 'NOT_ADMIN',
      message: 'This account doesn’t have admin access. Choose Buyer or Seller to sign in.',
    });
  }

  // "Keep me signed in" is on unless the form explicitly turned it off.
  const accessToken = await openSession(req, res, user, { persistent: req.body?.remember !== false });
  res.json(signedInBody('Login successful', accessToken, user));
};

// GET /api/auth/me  (protected)
export const getMe = async (req, res) => {
  const user = await User.findById(req.user.id);
  if (!user) return res.status(404).json({ success: false, message: 'User not found' });

  res.json({ success: true, user: userResponse(user) });
};

// POST /api/auth/refresh, /logout, /logout-all and /sessions: see sessionController.ts.
