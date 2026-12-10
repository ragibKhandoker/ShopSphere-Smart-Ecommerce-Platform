import bcrypt from 'bcrypt';
import User from '../models/User.js';
import { generateToken } from '../utils/token.js';
import { validateLogin, validateRegister } from '../validators/authValidator.js';

// Compared against when the email doesn't exist, so a failed login takes the same time
// whether or not the account exists (prevents discovering registered emails by timing).
let dummyHash;
const getDummyHash = async () => (dummyHash ??= await bcrypt.hash('shopsphere-dummy-password', 12));

export const userResponse = (user) => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  phone: user.phone,
  avatar: user.avatar || '',
  role: user.role,
  createdAt: user.createdAt,
});

const validationError = (res, errors) =>
  res.status(400).json({
    success: false,
    message: Object.values(errors)[0],
    errors,
  });

// POST /api/auth/register
export const register = async (req, res) => {
  const { data, errors } = validateRegister(req.body);
  if (Object.keys(errors).length) return validationError(res, errors);

  if (await User.exists({ email: data.email })) {
    return res.status(409).json({
      success: false,
      message: 'An account with this email already exists',
      errors: { email: 'An account with this email already exists' },
    });
  }

  // Role is never taken from the request: every public sign-up is a customer.
  const user = await User.create({ ...data, role: 'customer' });

  res.status(201).json({
    success: true,
    message: 'Registration successful',
    token: generateToken(user._id),
    user: userResponse(user),
  });
};

// POST /api/auth/login
export const login = async (req, res) => {
  const { data, errors } = validateLogin(req.body);
  if (Object.keys(errors).length) return validationError(res, errors);

  const user = await User.findOne({ email: data.email }).select('+password');
  // Google-only accounts have no password: they fail like a wrong password.
  const passwordOk = user?.password
    ? await user.comparePassword(data.password)
    : await bcrypt.compare(data.password, await getDummyHash()).then(() => false);

  if (!user || !passwordOk) {
    // Same message for unknown email and wrong password, so accounts can't be discovered.
    return res.status(401).json({ success: false, message: 'Invalid email or password' });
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
