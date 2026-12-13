import type { Request, Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { fail } from '../utils/apiResponse.ts';

// Per-IP limits for the sign-up and sign-in endpoints. They sit in front of the per-email limits in
// registrationController (60 s cooldown, codes per hour, 5 tries per code), so one address
// can't flood inboxes with codes or try codes for many sign-ups at once.
// Behind a proxy (Render, Vercel…) app.js sets "trust proxy" so req.ip is the visitor's IP.

const limitFromEnv = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

const limiter = (envName: string, fallbackMax: number, message: string, { skipSuccessfulRequests = false } = {}) =>
  rateLimit({
    windowMs: 15 * 60_000,
    limit: () => limitFromEnv(envName, fallbackMax),
    skipSuccessfulRequests,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req: Request, res: Response, _next, options) => {
      const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
      const retryAfter = resetTime ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000)) : 900;
      fail(res, options.statusCode, 'RATE_LIMITED', message, { retryAfter });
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

/** POST /api/auth/login: 10 failed sign-ins per IP per 15 minutes (successful ones don't count). */
export const loginLimiter = limiter(
  'LOGIN_RATE_LIMIT',
  10,
  'Too many failed sign-in attempts from this network. Please wait 15 minutes and try again.',
  { skipSuccessfulRequests: true },
);

/** POST /api/auth/refresh: 60 per IP per 15 minutes (a tab refreshes about every 15 minutes). */
export const refreshLimiter = limiter(
  'REFRESH_RATE_LIMIT',
  60,
  'Too many session refreshes from this network. Please wait a few minutes and try again.',
);

/** POST /api/auth/forgot-password: 10 code requests per IP per 15 minutes. */
export const forgotPasswordLimiter = limiter(
  'FORGOT_PASSWORD_RATE_LIMIT',
  10,
  'Too many password reset requests from this network. Please wait 15 minutes and try again.',
);

/** POST /api/auth/verify-reset-code: 30 code checks per IP per 15 minutes. */
export const verifyResetCodeLimiter = limiter(
  'RESET_VERIFY_RATE_LIMIT',
  30,
  'Too many verification attempts from this network. Please wait a few minutes and try again.',
);

/** POST /api/auth/reset-password: 10 per IP per 15 minutes. */
export const resetPasswordLimiter = limiter(
  'RESET_PASSWORD_RATE_LIMIT',
  10,
  'Too many password reset attempts from this network. Please wait a few minutes and try again.',
);

/** POST / PUT / PATCH / DELETE /api/categories: 120 category changes per IP per 15 minutes. */
export const categoryWriteLimiter = limiter(
  'CATEGORY_WRITE_RATE_LIMIT',
  120,
  'Too many category changes from this network. Please wait a few minutes and try again.',
);

/** POST / PUT / DELETE /api/products: 120 product changes per IP per 15 minutes. */
export const productWriteLimiter = limiter(
  'PRODUCT_WRITE_RATE_LIMIT',
  120,
  'Too many product changes from this network. Please wait a few minutes and try again.',
);

/** POST /api/coupons/validate: 120 per IP per 15 minutes (the checkout asks again when the cart changes). */
export const couponCheckLimiter = limiter(
  'COUPON_CHECK_RATE_LIMIT',
  120,
  'Too many coupon attempts from this network. Please wait a few minutes and try again.',
);

/** POST / DELETE /api/wishlist: 300 wishlist changes per IP per 15 minutes. */
export const wishlistWriteLimiter = limiter(
  'WISHLIST_WRITE_RATE_LIMIT',
  300,
  'Too many wishlist changes from this network. Please wait a few minutes and try again.',
);
