import type { ForgotPasswordRequest, ResetPasswordRequest, VerifyResetCodeRequest } from '@shopsphere/shared';
import { EMAIL_RE, passwordIssues } from './authValidator.ts';

// Input checks for the forgot-password endpoints. Each returns { data, errors }: `data` holds
// only the cleaned, allowed fields; `errors` maps field -> message (empty when valid).

type Body = Record<string, unknown> | undefined;
type Errors = Record<string, string>;

const str = (v: unknown) => (typeof v === 'string' ? v : '');

const emailError = (email: string) =>
  !email ? 'Email is required' : !EMAIL_RE.test(email) || email.length > 254 ? 'Please enter a valid email address' : '';

const cleanEmail = (body: Body) => str(body?.email).trim().toLowerCase();

// Reset tokens are 32 random bytes in base64url (43 characters).
export const RESET_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

/** POST /api/auth/forgot-password   { email } */
export const validateForgotPassword = (body: Body) => {
  const email = cleanEmail(body);
  const errors: Errors = {};
  const e = emailError(email);
  if (e) errors.email = e;
  return { data: { email } satisfies ForgotPasswordRequest, errors };
};

/** POST /api/auth/verify-reset-code   { email, code } */
export const validateVerifyResetCode = (body: Body) => {
  const email = cleanEmail(body);
  const code = str(body?.code).replace(/\s+/g, '');
  const errors: Errors = {};
  const e = emailError(email);
  if (e) errors.email = e;
  if (!code) errors.code = 'Enter the 6-digit code from the email';
  else if (!/^\d{6}$/.test(code)) errors.code = 'The code is 6 digits';
  return { data: { email, code } satisfies VerifyResetCodeRequest, errors };
};

/** POST /api/auth/reset-password   { resetToken, newPassword, confirmPassword } */
export const validateResetPassword = (body: Body) => {
  const resetToken = str(body?.resetToken).trim();
  const newPassword = str(body?.newPassword);
  const confirmPassword = str(body?.confirmPassword);
  const errors: Errors = {};

  if (!newPassword) errors.newPassword = 'New password is required';
  else if (newPassword.length > 128) errors.newPassword = 'Password must be at most 128 characters';
  else {
    const issues: string[] = passwordIssues(newPassword);
    if (issues.length) errors.newPassword = `Password must contain ${issues.join(', ')}`;
  }

  if (!confirmPassword) errors.confirmPassword = 'Please confirm your new password';
  else if (confirmPassword !== newPassword) errors.confirmPassword = 'Passwords don’t match';

  return { data: { resetToken, newPassword } satisfies Omit<ResetPasswordRequest, 'confirmPassword'>, errors };
};
