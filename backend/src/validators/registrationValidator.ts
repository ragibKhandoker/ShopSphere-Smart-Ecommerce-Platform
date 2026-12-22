import type { ResendCodeRequest, VerifyEmailRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { email, emailCode, refuseWith } from './commonValidator.ts';

// The email-code steps of sign-up: verify and resend.

// base64url of 32 random bytes = 43 characters. It comes from our own sign-up response, so a bad
// one means the page is stale: the visitor has to sign up again.
const TICKET_RE = /^[A-Za-z0-9_-]{43}$/;

const ticket = z
  .unknown()
  .optional()
  .transform((v) => (typeof v === 'string' ? v.trim() : ''))
  .refine((v) => TICKET_RE.test(v), {
    error: 'This verification session is not valid. Please sign up again.',
    ...refuseWith('SESSION_INVALID'),
  });

// The first problem decides the reply: a mistyped code is told as such, even on a stale page.

// POST /api/v1/auth/verify-otp
export const verifyOtpRequest = {
  body: z.strictObject({ otp: emailCode, ticket, email }) satisfies z.ZodType<VerifyEmailRequest>,
};

// POST /api/v1/auth/resend-otp
export const resendOtpRequest = {
  body: z.strictObject({ ticket, email }) satisfies z.ZodType<ResendCodeRequest>,
};
