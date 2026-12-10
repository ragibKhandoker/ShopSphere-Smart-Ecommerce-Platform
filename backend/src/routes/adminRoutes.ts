import { Router } from 'express';
import { getDashboardStats } from '../controllers/dashboardController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.js';

// Admin-only API. The check runs here on the server for every request,
// so hiding the page in the frontend is never the only protection.
const router = Router();

router.use(authMiddleware, authorize('admin'));

router.get('/dashboard/stats', getDashboardStats);

export default router;
