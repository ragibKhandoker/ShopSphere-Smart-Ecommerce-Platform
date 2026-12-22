import type { ForgotPasswordRequest, VerifyResetCodeRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { email, emailCode, newPassword, refuseWith, samePassword } from './commonValidator.ts';

// The three steps of a forgotten password (/api/v1/auth).

// POST /api/v1/auth/forgot-password
export const forgotPasswordRequest = {
  body: z.strictObject({ email }) satisfies z.ZodType<ForgotPasswordRequest>,
};

// POST /api/v1/auth/verify-reset-code
export const verifyResetCodeRequest = {
  body: z.strictObject({ email, code: emailCode }) satisfies z.ZodType<VerifyResetCodeRequest>,
};

// Reset tokens are 32 random bytes in base64url (43 characters).
const RESET_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

// POST /api/v1/auth/reset-password
export const resetPasswordRequest = {
  body: z
    .strictObject({
      // First, so a lost session is told before anything about the password.
      resetToken: z
        .unknown()
        .optional()
        .transform((v) => (typeof v === 'string' ? v.trim() : ''))
        .refine((v) => v !== '', {
          error: 'Your reset session is missing. Please start again.',
          ...refuseWith('RESET_TOKEN_MISSING'),
        })
        .refine((v) => RESET_TOKEN_RE.test(v), {
          error: 'This reset link is not valid. Please request a new code.',
          ...refuseWith('RESET_TOKEN_INVALID'),
        }),
      newPassword: newPassword('New password is required'),
      confirmPassword: z.string('Please confirm your new password').min(1, 'Please confirm your new password'),
    })
    .refine(...samePassword('newPassword', 'Passwords don’t match'))
    .transform(({ resetToken, newPassword }) => ({ resetToken, newPassword })),
};
