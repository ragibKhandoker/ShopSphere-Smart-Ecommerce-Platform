import jwt from 'jsonwebtoken';

const getSecret = () => {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not set. Add it to backend/.env (see .env.example).');
  return secret;
};

// Signs a JWT whose subject is the user's id. Expiry comes from JWT_EXPIRES_IN (default 7 days).
export const generateToken = (userId) =>
  jwt.sign({}, getSecret(), {
    subject: userId.toString(),
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
    algorithm: 'HS256',
  });

// Returns the decoded payload, or throws (TokenExpiredError / JsonWebTokenError).
export const verifyToken = (token) => jwt.verify(token, getSecret(), { algorithms: ['HS256'] });
