import type { ResendTwoFactorRequest, TwoFactorPasswordRequest, VerifyTwoFactorRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { emailCode, refuseWith } from './commonValidator.ts';

// Two-step sign-in (/api/v1/auth/two-factor).

// base64url of 32 random bytes = 43 characters. It comes from our own reply, so a bad one means the
// page is stale: the visitor has to enter the password again.
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

const challengeToken = z
  .unknown()
  .optional()
  .transform((v) => (typeof v === 'string' ? v.trim() : ''))
  .refine((v) => TOKEN_RE.test(v), {
    error: 'This verification is no longer valid. Please start again.',
    ...refuseWith('SESSION_INVALID'),
  });

// PATCH /api/v1/auth/two-factor/enable and /disable
// Only checked against the account: old passwords may not follow today's rules.
export const twoFactorPasswordRequest = {
  body: z.strictObject({
    currentPassword: z.string('Current password is required').min(1, 'Current password is required').max(128, 'Current password is incorrect'),
  }) satisfies z.ZodType<TwoFactorPasswordRequest>,
};

// POST /api/v1/auth/two-factor/verify and /enable/verify
// The first problem decides the reply: a mistyped code is told as such, even on a stale page.
export const verifyTwoFactorRequest = {
  body: z.strictObject({ code: emailCode, challengeToken }) satisfies z.ZodType<VerifyTwoFactorRequest>,
};

// POST /api/v1/auth/two-factor/resend
export const resendTwoFactorRequest = {
  body: z.strictObject({ challengeToken }) satisfies z.ZodType<ResendTwoFactorRequest>,
};
