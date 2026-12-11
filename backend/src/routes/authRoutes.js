import { Router } from 'express';
import { getMe, login, logout } from '../controllers/authController.js';
import { googleAuth } from '../controllers/googleAuthController.ts';
import { register, resendOtp, verifyOtp } from '../controllers/registrationController.ts';
import { authMiddleware } from '../middleware/authMiddleware.js';
import { registerLimiter, resendOtpLimiter, verifyOtpLimiter } from '../middleware/rateLimitMiddleware.ts';

const router = Router();

// Email sign-up: register -> code emailed -> verify-otp creates the account.
router.post('/register', registerLimiter, register);
router.post('/verify-otp', verifyOtpLimiter, verifyOtp);
router.post('/resend-otp', resendOtpLimiter, resendOtp);

router.post('/login', login);
router.post('/google', googleAuth);
router.get('/me', authMiddleware, getMe);
router.post('/logout', authMiddleware, logout);

export default router;
