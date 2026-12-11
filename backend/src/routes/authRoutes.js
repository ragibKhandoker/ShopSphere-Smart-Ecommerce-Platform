import { Router } from 'express';
import { getMe, login } from '../controllers/authController.js';
import { googleAuth } from '../controllers/googleAuthController.ts';
import { forgotPassword, resetPassword, verifyResetCode } from '../controllers/passwordResetController.ts';
import { register, resendOtp, verifyOtp } from '../controllers/registrationController.ts';
import { getSessions, logout, logoutAll, refresh, revokeSession } from '../controllers/sessionController.ts';
import { authMiddleware } from '../middleware/authMiddleware.js';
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

const router = Router();

// Replies here carry tokens or account data: never cached.
router.use(noStore);

// Email sign-up: register -> code emailed -> verify-otp creates the account and signs in.
router.post('/register', registerLimiter, register);
router.post('/verify-otp', verifyOtpLimiter, verifyOtp);
router.post('/resend-otp', resendOtpLimiter, resendOtp);

// Sign-in: access token in the body, refresh token in an httpOnly cookie.
router.post('/login', loginLimiter, login);
router.post('/google', googleAuth);

// Forgot password: code emailed -> code checked (one-time reset token) -> new password.
router.post('/forgot-password', forgotPasswordLimiter, forgotPassword);
router.post('/verify-reset-code', verifyResetCodeLimiter, verifyResetCode);
router.post('/reset-password', resetPasswordLimiter, resetPassword);

// Cookie-authenticated: CSRF-guarded.
router.post('/refresh', refreshLimiter, requireCsrfHeader, refresh);
router.post('/logout', requireCsrfHeader, logout);

// Access-token-authenticated.
router.get('/me', authMiddleware, getMe);
router.post('/logout-all', authMiddleware, logoutAll);
router.get('/sessions', authMiddleware, getSessions);
router.delete('/sessions/:id', authMiddleware, revokeSession);

export default router;
