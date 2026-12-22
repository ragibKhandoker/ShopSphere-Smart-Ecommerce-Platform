// Forgot password calls (/api/v1/auth). Public: no access token needed.
import type {
  ApiMessage,
  ForgotPasswordRequest,
  ForgotPasswordResponse,
  ResetPasswordRequest,
  VerifyResetCodeRequest,
  VerifyResetCodeResponse,
} from '@shopsphere/shared';
import { send } from './client.ts';

export const passwordResetApi = {
  /** Emails a 6-digit code if the address has an account. The reply is the same either way. Also the "resend". */
  forgotPassword: (email: string) =>
    send<ForgotPasswordResponse>('POST', '/auth/forgot-password', { email } satisfies ForgotPasswordRequest),

  /** A correct code returns a one-time reset token, valid for `expiresIn` seconds. */
  verifyResetCode: (email: string, code: string) =>
    send<VerifyResetCodeResponse>('POST', '/auth/verify-reset-code', { email, code } satisfies VerifyResetCodeRequest),

  resetPassword: (resetToken: string, newPassword: string, confirmPassword: string) =>
    send<ApiMessage>('POST', '/auth/reset-password', { resetToken, newPassword, confirmPassword } satisfies ResetPasswordRequest),
};
