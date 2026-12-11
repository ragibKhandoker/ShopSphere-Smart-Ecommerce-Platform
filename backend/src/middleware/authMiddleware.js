import User from '../models/User.js';
import { verifyToken } from '../utils/token.js';

const reject = (res, message) => res.status(401).json({ success: false, message });

// Requires a valid "Authorization: Bearer <token>" header.
// On success sets req.user = { id, role } for the authenticated user.
export const authMiddleware = async (req, res, next) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return reject(res, 'Not authorized: no token provided');
  }

  let payload;
  try {
    payload = verifyToken(token);
  } catch (err) {
    return reject(
      res,
      err.name === 'TokenExpiredError'
        ? 'Your session has expired. Please log in again'
        : 'Not authorized: invalid token',
    );
  }

  // The account may have been deleted after the token was issued.
  const user = await User.findById(payload.sub).select('_id role isActive').lean();
  if (!user) return reject(res, 'Not authorized: user no longer exists');
  if (user.isActive === false) return reject(res, 'This account has been deactivated');

  req.user = { id: user._id.toString(), role: user.role };
  next();
};

// Use after authMiddleware to restrict a route to certain roles, e.g. authorize('admin').
export const authorize =
  (...roles) =>
  (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Forbidden: you do not have access to this resource' });
    }
    next();
  };
