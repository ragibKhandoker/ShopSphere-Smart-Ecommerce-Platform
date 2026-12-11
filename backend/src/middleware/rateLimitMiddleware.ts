import type { Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';

// Per-IP limits for the sign-up endpoints. They sit in front of the per-email limits in
// registrationController (60 s cooldown, codes per hour, 5 tries per code), so one address
// can't flood inboxes with codes or try codes for many sign-ups at once.
// Behind a proxy (Render, Vercel…) app.js sets "trust proxy" so req.ip is the visitor's IP.

const limitFromEnv = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

const limiter = (envName: string, fallbackMax: number, message: string) =>
  rateLimit({
    windowMs: 15 * 60_000,
    limit: () => limitFromEnv(envName, fallbackMax),
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req: Request, res: Response, _next, options) => {
      const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
      const retryAfter = resetTime ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000)) : 900;
      res.status(options.statusCode).json({ success: false, code: 'RATE_LIMITED', message, retryAfter });
    },
  });

/** POST /api/auth/register: 10 sign-up attempts per IP per 15 minutes. */
export const registerLimiter = limiter(
  'REGISTER_RATE_LIMIT',
  10,
  'Too many sign-up attempts from this network. Please wait 15 minutes and try again.',
);

/** POST /api/auth/verify-otp: 30 code checks per IP per 15 minutes. */
export const verifyOtpLimiter = limiter(
  'OTP_VERIFY_RATE_LIMIT',
  30,
  'Too many verification attempts from this network. Please wait a few minutes and try again.',
);

/** POST /api/auth/resend-otp: 10 resends per IP per 15 minutes. */
export const resendOtpLimiter = limiter(
  'OTP_RESEND_RATE_LIMIT',
  10,
  'Too many code requests from this network. Please wait a few minutes and try again.',
);
