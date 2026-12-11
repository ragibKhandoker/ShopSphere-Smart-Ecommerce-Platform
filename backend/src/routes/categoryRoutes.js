import { Router } from 'express';
import { createCategory, getCategories } from '../controllers/categoryController.js';
import { authMiddleware, authorize } from '../middleware/authMiddleware.js';

const router = Router();

// Anyone can list categories; only admins add them (sellers pick from this list).
router.route('/').get(getCategories).post(authMiddleware, authorize('admin'), createCategory);

export default router;
