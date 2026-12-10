import { Router } from 'express';
import { getMe, login, logout, register } from '../controllers/authController.js';
import { googleAuth } from '../controllers/googleAuthController.ts';
import { authMiddleware } from '../middleware/authMiddleware.js';

const router = Router();

router.post('/register', register);
router.post('/login', login);
router.post('/google', googleAuth);
router.get('/me', authMiddleware, getMe);
router.post('/logout', authMiddleware, logout);

export default router;
