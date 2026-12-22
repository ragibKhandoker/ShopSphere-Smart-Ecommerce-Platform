import { Router } from 'express';
import { getProfilePhoto } from '../controllers/userController.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { userPhotoRequest } from '../validators/accountValidator.ts';
import uploadRoutes from './uploadRoutes.ts';

// Pictures whose URLs are saved in the database (docs/API_VERSIONING.md): product photos kept on this server
// (product.images: /api/uploads/products/<file>) and profile photos (user.avatar: /api/users/<id>/photo?v=...).
// Saved URLs can't follow a version change, so these paths have no version and always answer, whatever
// API_LEGACY_ROUTES says. They are files, not part of the versioned API; the same photo is also at
// /api/v1/users/<id>/photo. Mounted under /api by routes/index.ts.
const router = Router();

router.use('/uploads/products', uploadRoutes);
router.get('/users/:userId/photo', validateRequest(userPhotoRequest), getProfilePhoto);

export default router;
