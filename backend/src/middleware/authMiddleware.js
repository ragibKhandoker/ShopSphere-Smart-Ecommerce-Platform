import User from '../models/User.js';
import { isSessionActive } from '../services/sessionService.ts';
import { verifyAccessToken } from '../utils/accessToken.ts';

// Every 401 carries a machine-readable `code`. The frontend renews the access token on
// TOKEN_EXPIRED / TOKEN_INVALID / NO_TOKEN and signs out on the others.
const reject = (res, code, message) => res.status(401).json({ success: false, code, message });

// Requires a valid "Authorization: Bearer <access token>" header whose session is still live.
// On success sets req.user = { id, role, sessionId }.
export const authMiddleware = async (req, res, next) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');

  if (scheme !== 'Bearer' || !token) {
    return reject(res, 'NO_TOKEN', 'Not authorized: no token provided');
  }

  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch (err) {
    return err.name === 'TokenExpiredError'
      ? reject(res, 'TOKEN_EXPIRED', 'Your session has expired. Please sign in again')
      : reject(res, 'TOKEN_INVALID', 'Not authorized: invalid token');
  }

  // The account may have been deleted or deactivated, or the session signed out, after the
  // token was issued.
  const [user, sessionActive] = await Promise.all([
    User.findById(payload.sub).select('_id role isActive').lean(),
    isSessionActive(payload.sid),
  ]);
  if (!user) return reject(res, 'USER_NOT_FOUND', 'Not authorized: user no longer exists');
  if (user.isActive === false) return reject(res, 'ACCOUNT_DISABLED', 'This account has been deactivated');
  if (!sessionActive) return reject(res, 'SESSION_REVOKED', 'You have been signed out. Please sign in again');

  req.user = { id: user._id.toString(), role: user.role, sessionId: payload.sid };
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
