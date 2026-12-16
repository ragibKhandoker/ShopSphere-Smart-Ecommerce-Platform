import { Router } from 'express';
import { getMe, login } from '../controllers/authController.ts';
import {
  deleteDevice,
  getDeviceDetails,
  getDevices,
  revokeAllDevices,
  revokeOneDevice,
  signOutOneDevice,
} from '../controllers/deviceController.ts';
import { googleAuth } from '../controllers/googleAuthController.ts';
import { forgotPassword, resetPassword, verifyResetCode } from '../controllers/passwordResetController.ts';
import { register, resendOtp, verifyOtp } from '../controllers/registrationController.ts';
import { getSessions, logout, logoutAll, refresh, revokeOtherSessions, revokeSession } from '../controllers/sessionController.ts';
import {
  confirmTwoFactor,
  disableTwoFactor,
  enableTwoFactor,
  resendTwoFactor,
  verifyTwoFactor,
} from '../controllers/twoFactorController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { noStore, requireCsrfHeader } from '../middleware/cookieAuthMiddleware.ts';
import {
  accountGuessLimiter,
  deviceLimiter,
  forgotPasswordLimiter,
  loginLimiter,
  refreshLimiter,
  registerLimiter,
  resendOtpLimiter,
  resetPasswordLimiter,
  twoFactorResendLimiter,
  twoFactorSettingsLimiter,
  twoFactorVerifyLimiter,
  verifyOtpLimiter,
  verifyResetCodeLimiter,
  googleLoginLimiter,
} from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { googleLoginRequest, loginRequest, registerRequest, sessionRequest } from '../validators/authValidator.ts';
import { deviceRequest } from '../validators/deviceValidator.ts';
import { forgotPasswordRequest, resetPasswordRequest, verifyResetCodeRequest } from '../validators/passwordResetValidator.ts';
import { resendOtpRequest, verifyOtpRequest } from '../validators/registrationValidator.ts';
import { resendTwoFactorRequest, twoFactorPasswordRequest, verifyTwoFactorRequest } from '../validators/twoFactorValidator.ts';

const router = Router();

// Replies here carry tokens or account data: never cached.
router.use(noStore);

// Email sign-up: register -> code emailed -> verify-otp creates the account and signs in.
router.post('/register', registerLimiter, validateRequest(registerRequest), register);
router.post('/verify-otp', verifyOtpLimiter, validateRequest(verifyOtpRequest), verifyOtp);
router.post('/resend-otp', resendOtpLimiter, validateRequest(resendOtpRequest), resendOtp);

// Sign-in: access token in the body, refresh token in an httpOnly cookie.
router.post('/login', loginLimiter, validateRequest(loginRequest), accountGuessLimiter, login);
router.post('/google', googleLoginLimiter, validateRequest(googleLoginRequest), googleAuth);

// Two-step sign-in. An account that uses it gets a code from /login and /google instead of a session;
// /two-factor/verify is then the only way to one.
router.post('/two-factor/verify', twoFactorVerifyLimiter, validateRequest(verifyTwoFactorRequest), verifyTwoFactor);
router.post('/two-factor/resend', twoFactorResendLimiter, validateRequest(resendTwoFactorRequest), resendTwoFactor);
router.patch('/two-factor/enable', authMiddleware, twoFactorSettingsLimiter, validateRequest(twoFactorPasswordRequest), enableTwoFactor);
router.post('/two-factor/enable/verify', authMiddleware, twoFactorVerifyLimiter, validateRequest(verifyTwoFactorRequest), confirmTwoFactor);
router.patch('/two-factor/disable', authMiddleware, twoFactorSettingsLimiter, validateRequest(twoFactorPasswordRequest), disableTwoFactor);

// Forgot password: code emailed -> code checked (one-time reset token) -> new password.
router.post('/forgot-password', forgotPasswordLimiter, validateRequest(forgotPasswordRequest), forgotPassword);
router.post('/verify-reset-code', verifyResetCodeLimiter, validateRequest(verifyResetCodeRequest), verifyResetCode);
router.post('/reset-password', resetPasswordLimiter, validateRequest(resetPasswordRequest), resetPassword);

// Cookie-authenticated: CSRF-guarded.
router.post('/refresh', refreshLimiter, requireCsrfHeader, refresh);
router.post('/logout', requireCsrfHeader, logout);

// Access-token-authenticated.
router.get('/me', authMiddleware, getMe);
router.post('/logout-all', authMiddleware, logoutAll);
router.get('/sessions', authMiddleware, deviceLimiter, getSessions);
router.post('/sessions/revoke-others', authMiddleware, deviceLimiter, revokeOtherSessions);
router.delete('/sessions/:id', authMiddleware, deviceLimiter, validateRequest(sessionRequest), revokeSession);

// Devices the user has signed in from.
router.get('/devices', authMiddleware, deviceLimiter, getDevices);
router.post('/devices/revoke-all', authMiddleware, deviceLimiter, revokeAllDevices);
router.get('/devices/:deviceId', authMiddleware, deviceLimiter, validateRequest(deviceRequest), getDeviceDetails);
router.post('/devices/:deviceId/sign-out', authMiddleware, deviceLimiter, validateRequest(deviceRequest), signOutOneDevice);
router.post('/devices/:deviceId/revoke', authMiddleware, deviceLimiter, validateRequest(deviceRequest), revokeOneDevice);
router.delete('/devices/:deviceId', authMiddleware, deviceLimiter, validateRequest(deviceRequest), deleteDevice);

export default router;
