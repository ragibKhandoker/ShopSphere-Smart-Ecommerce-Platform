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
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { passwordChangeLimiter, profilePhotoLimiter, resendOtpLimiter, verifyOtpLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { MAX_PHOTO_BYTES, PHOTO_TYPES } from '../models/ProfilePhoto.ts';
import {
  addAddressRequest,
  addressRequest,
  changePasswordRequest,
  updateAddressRequest,
  updateProfileRequest,
  uploadPhotoRequest,
  userPhotoRequest,
  verifyEmailCodeRequest,
} from '../validators/accountValidator.ts';

const router = Router();

// The image arrives as the raw request body (not JSON), up to the stored-photo limit.
const photoBody = express.raw({ type: [...PHOTO_TYPES], limit: MAX_PHOTO_BYTES });

// Public: profile pictures are shown wherever the user appears, like on any website.
router.get('/:userId/photo', validateRequest(userPhotoRequest), getProfilePhoto);

// My Account. Every route below needs a valid JWT and acts only on the signed-in user.
router.use(authMiddleware);

router.route('/profile').get(getProfile).put(validateRequest(updateProfileRequest), updateProfile);
router.get('/profile/completion', getProfileCompletion);
router
  .route('/profile/photo')
  .put(profilePhotoLimiter, photoBody, validateRequest(uploadPhotoRequest), uploadProfilePhoto)
  .delete(profilePhotoLimiter, removeProfilePhoto);
router.patch('/profile/avatar', profilePhotoLimiter, photoBody, validateRequest(uploadPhotoRequest), uploadProfilePhoto);
router.post('/profile/email/send-code', resendOtpLimiter, sendEmailCode);
router.post('/profile/email/verify', verifyOtpLimiter, validateRequest(verifyEmailCodeRequest), verifyEmailCode);
router.put('/change-password', passwordChangeLimiter, validateRequest(changePasswordRequest), changePassword);

router.route('/addresses').get(getAddresses).post(validateRequest(addAddressRequest), addAddress);
router
  .route('/addresses/:addressId')
  .put(validateRequest(updateAddressRequest), updateAddress)
  .delete(validateRequest(addressRequest), deleteAddress);
router.patch('/addresses/:addressId/default', validateRequest(addressRequest), setDefaultAddress);

export default router;
