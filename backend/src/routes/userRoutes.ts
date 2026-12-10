import express, { Router } from 'express';
import {
  addAddress,
  changePassword,
  deleteAddress,
  getAddresses,
  getProfile,
  getProfilePhoto,
  removeProfilePhoto,
  setDefaultAddress,
  updateAddress,
  updateProfile,
  uploadProfilePhoto,
} from '../controllers/userController.ts';
import { authMiddleware } from '../middleware/authMiddleware.js';
import { MAX_PHOTO_BYTES, PHOTO_TYPES } from '../models/ProfilePhoto.ts';

const router = Router();

// Public: profile pictures are shown wherever the user appears, like on any website.
router.get('/:userId/photo', getProfilePhoto);

// My Account. Every route below needs a valid JWT and acts only on the signed-in user.
router.use(authMiddleware);

router.route('/profile').get(getProfile).put(updateProfile);
router.put('/change-password', changePassword);
router
  .route('/profile/photo')
  // The image arrives as the raw request body (not JSON), up to the stored-photo limit.
  .put(express.raw({ type: [...PHOTO_TYPES], limit: MAX_PHOTO_BYTES }), uploadProfilePhoto)
  .delete(removeProfilePhoto);

router.route('/addresses').get(getAddresses).post(addAddress);
router.route('/addresses/:addressId').put(updateAddress).delete(deleteAddress);
router.patch('/addresses/:addressId/default', setDefaultAddress);

export default router;
