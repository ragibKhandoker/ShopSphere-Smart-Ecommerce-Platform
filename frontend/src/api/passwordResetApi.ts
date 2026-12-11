// Forgot password calls (/api/auth). Public: no access token needed.
import type { ResetCodeInfo } from '../types/account.ts';
import { request } from './client.js';

const post = <T>(path: string, body: unknown): Promise<T> => request(path, { method: 'POST', body: JSON.stringify(body) });

export const passwordResetApi = {
  /** Emails a 6-digit code if the address has an account. The reply is the same either way. Also the "resend". */
  forgotPassword: (email: string) =>
    post<{ message: string; verification: ResetCodeInfo }>('/auth/forgot-password', { email }),

  /** A correct code returns a one-time reset token, valid for `expiresIn` seconds. */
  verifyResetCode: (email: string, code: string) =>
    post<{ message: string; data: { resetToken: string; expiresIn: number } }>('/auth/verify-reset-code', { email, code }),

  resetPassword: (resetToken: string, newPassword: string, confirmPassword: string) =>
    post<{ message: string }>('/auth/reset-password', { resetToken, newPassword, confirmPassword }),
};
