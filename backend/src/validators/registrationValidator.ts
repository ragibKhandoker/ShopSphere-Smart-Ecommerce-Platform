import type { ResendCodeRequest, VerifyEmailRequest } from '@shopsphere/shared';
// Validation for the email-code steps of sign-up (verify and resend).
// Like the other validators: returns { data, errors } with only the cleaned, allowed fields.
import { EMAIL_RE } from './authValidator.ts';

type Errors = Record<string, string>;

const str = (v: unknown) => (typeof v === 'string' ? v : '');

// base64url of 32 random bytes = 43 characters.
const TICKET_RE = /^[A-Za-z0-9_-]{43}$/;

const readSession = (body: Record<string, unknown>, errors: Errors): ResendCodeRequest => {
  const email = str(body.email).trim().toLowerCase();
  const ticket = str(body.ticket).trim();
  if (!email || !EMAIL_RE.test(email) || email.length > 254) errors.email = 'Please enter a valid email address';
  // The ticket comes from our own sign-up response, so a bad one means the page is stale.
  if (!TICKET_RE.test(ticket)) errors.ticket = 'This verification session is not valid. Please sign up again.';
  return { email, ticket };
};

export const validateVerifyOtp = (body: unknown = {}) => {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const errors: Errors = {};
  const { email, ticket } = readSession(b, errors);
  // Accept "123 456" or "123-456" as typed or pasted; keep only the digits.
  const otp = str(b.otp).replace(/[\s-]/g, '');
  if (!otp) errors.otp = 'Enter the 6-digit code from the email';
  else if (!/^\d{6}$/.test(otp)) errors.otp = 'The code is 6 digits';
  const data: VerifyEmailRequest = { email, ticket, otp };
  return { data, errors };
};

export const validateResendOtp = (body: unknown = {}) => {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const errors: Errors = {};
  return { data: readSession(b, errors), errors };
};
