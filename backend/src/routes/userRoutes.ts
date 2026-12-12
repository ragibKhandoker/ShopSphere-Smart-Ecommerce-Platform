import express, { Router } from 'express';
import { sendEmailCode, verifyEmailCode } from '../controllers/emailVerificationController.ts';
import {
  addAddress,
  changePassword,
  deleteAddress,
  getAddresses,
  getProfile,
  getProfileCompletion,
  getProfilePhoto,
  removeProfilePhoto,
  setDefaultAddress,
  updateAddress,
  updateProfile,
  uploadProfilePhoto,
} from '../controllers/userController.ts';
import { authMiddleware } from '../middleware/authMiddleware.js';
import { resendOtpLimiter, verifyOtpLimiter } from '../middleware/rateLimitMiddleware.ts';
import { MAX_PHOTO_BYTES, PHOTO_TYPES } from '../models/ProfilePhoto.ts';

const router = Router();

// The image arrives as the raw request body (not JSON), up to the stored-photo limit.
const photoBody = express.raw({ type: [...PHOTO_TYPES], limit: MAX_PHOTO_BYTES });

// Public: profile pictures are shown wherever the user appears, like on any website.
router.get('/:userId/photo', getProfilePhoto);

// My Account. Every route below needs a valid JWT and acts only on the signed-in user.
router.use(authMiddleware);

router.route('/profile').get(getProfile).put(updateProfile);
router.get('/profile/completion', getProfileCompletion);
router.route('/profile/photo').put(photoBody, uploadProfilePhoto).delete(removeProfilePhoto);
router.patch('/profile/avatar', photoBody, uploadProfilePhoto);
router.post('/profile/email/send-code', resendOtpLimiter, sendEmailCode);
router.post('/profile/email/verify', verifyOtpLimiter, verifyEmailCode);
router.put('/change-password', changePassword);

router.route('/addresses').get(getAddresses).post(addAddress);
router.route('/addresses/:addressId').put(updateAddress).delete(deleteAddress);
router.patch('/addresses/:addressId/default', setDefaultAddress);

export default router;
