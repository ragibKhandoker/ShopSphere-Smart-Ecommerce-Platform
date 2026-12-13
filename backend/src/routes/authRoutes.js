import { Router } from 'express';
import { getMe, login } from '../controllers/authController.ts';
import { googleAuth } from '../controllers/googleAuthController.ts';
import { forgotPassword, resetPassword, verifyResetCode } from '../controllers/passwordResetController.ts';
import { register, resendOtp, verifyOtp } from '../controllers/registrationController.ts';
import { getSessions, logout, logoutAll, refresh, revokeSession } from '../controllers/sessionController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { noStore, requireCsrfHeader } from '../middleware/cookieAuthMiddleware.ts';
import {
  forgotPasswordLimiter,
  loginLimiter,
  refreshLimiter,
  registerLimiter,
  resendOtpLimiter,
  resetPasswordLimiter,
  verifyOtpLimiter,
  verifyResetCodeLimiter,
} from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { googleLoginRequest, loginRequest, registerRequest, sessionRequest } from '../validators/authValidator.ts';
import { forgotPasswordRequest, resetPasswordRequest, verifyResetCodeRequest } from '../validators/passwordResetValidator.ts';
import { resendOtpRequest, verifyOtpRequest } from '../validators/registrationValidator.ts';

const router = Router();

// Replies here carry tokens or account data: never cached.
router.use(noStore);

// Email sign-up: register -> code emailed -> verify-otp creates the account and signs in.
router.post('/register', registerLimiter, validateRequest(registerRequest), register);
router.post('/verify-otp', verifyOtpLimiter, validateRequest(verifyOtpRequest), verifyOtp);
router.post('/resend-otp', resendOtpLimiter, validateRequest(resendOtpRequest), resendOtp);

// Sign-in: access token in the body, refresh token in an httpOnly cookie.
router.post('/login', loginLimiter, validateRequest(loginRequest), login);
router.post('/google', validateRequest(googleLoginRequest), googleAuth);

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
router.get('/sessions', authMiddleware, getSessions);
router.delete('/sessions/:id', authMiddleware, validateRequest(sessionRequest), revokeSession);

export default router;
