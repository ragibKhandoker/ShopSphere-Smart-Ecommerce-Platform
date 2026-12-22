import type {
  AddressesChangedResponse,
  AddressesResponse,
  ChangePasswordResponse,
  ProfileCompletionResponse,
  ProfileResponse,
  SaveAddressResponse,
  UserResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import type mongoose from 'mongoose';
import { API_BASE } from '../config/apiVersion.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import ProfilePhoto from '../models/ProfilePhoto.ts';
import User, { MAX_ADDRESSES } from '../models/User.js';
import { sendSecurityAlert } from '../services/accountNotifications.ts';
import { audit, recordAudit } from '../services/auditLog.ts';
import { maskEmail } from '../services/emailService.ts';
import { notify } from '../services/notifications.ts';
import { hasChosenPreferences } from '../services/notificationPreferences.ts';
import { profileCompletion, type CompletionUser } from '../services/profileCompletion.ts';
import { revokeAllSessions } from '../services/sessionService.ts';
import { clearAttempts } from '../services/signInLock.ts';
import { cancelChallenges } from '../services/twoFactor.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import { addressJson } from '../utils/modelJson.ts';
import { profileNotice } from '../views/notifications/index.ts';
import {
  addAddressRequest,
  addressRequest,
  changePasswordRequest,
  updateAddressRequest,
  updateProfileRequest,
  uploadPhotoRequest,
  userPhotoRequest,
} from '../validators/accountValidator.ts';
import { userResponse, type UserRecord } from './authController.ts';

// My Account: profile, saved addresses and password of the signed-in user.
// Every handler runs after authMiddleware and only ever loads the user whose id is in the
// verified JWT (req.user.id). No id from the URL or body is used to pick the user, so one
// account can never read or change another's data.

const currentUserId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

const userNotFound = (res: Response) => fail(res, 404, 'USER_NOT_FOUND', 'User not found');

const addressNotFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'Address not found');

interface AddressDoc {
  _id: mongoose.Types.ObjectId;
  isDefault: boolean;
  createdAt?: Date;
  set(values: object): void;
  deleteOne(): void;
  toJSON(): unknown;
}

// The User model is plain JS, so its inferred types are loose. This is the part of a
// loaded user document that the account handlers use.
interface AccountUser extends UserRecord {
  _id: mongoose.Types.ObjectId;
  password?: string;
  passwordChangedAt?: Date;
  addresses: mongoose.Types.DocumentArray<AddressDoc>;
  comparePassword(candidate: string): Promise<boolean>;
  isModified(field: string): boolean;
  set(values: object): void;
  save(): Promise<unknown>;
}

const loadUser = async (req: Request, select?: string): Promise<AccountUser | null> => {
  const query = User.findById(currentUserId(req));
  if (select) query.select(select);
  return (await query) as unknown as AccountUser | null;
};

// The default address first, then newest first.
const sortedAddresses = (addresses: AddressDoc[]) =>
  [...addresses].sort(
    (a, b) => Number(b.isDefault) - Number(a.isDefault) || (b.createdAt?.getTime() ?? 0) - (a.createdAt?.getTime() ?? 0),
  );

const addressList = (addresses: AddressDoc[]) => sortedAddresses(addresses).map(addressJson);

const makeDefault = (addresses: AddressDoc[], id: string) => {
  for (const a of addresses) a.isDefault = a._id.toString() === id;
};

// ---------- Profile ----------

// GET /api/users/profile
export const getProfile = async (req: Request, res: Reply<ProfileResponse>) => {
  // The hash is loaded only to tell whether a password exists; userResponse never includes it.
  const user = await loadUser(req, '+password');
  if (!user) return userNotFound(res);

  res.json({ success: true, user: userResponse(user), hasPassword: Boolean(user.password) });
};

// GET /api/users/profile/completion   How complete the profile is, and what is missing.
export const getProfileCompletion = async (req: Request, res: Reply<ProfileCompletionResponse>) => {
  const user = await loadUser(req);
  if (!user) return userNotFound(res);
  const { name, email, isEmailVerified, phone, avatar, addresses } = user as unknown as CompletionUser;
  const account = { name, email, isEmailVerified, phone, avatar, addresses };

  res.json({ success: true, ...profileCompletion({ ...account, preferencesChosen: await hasChosenPreferences(currentUserId(req)) }) });
};

// PUT /api/users/profile   body: { name, email, phone, dateOfBirth? }
export const updateProfile = async (req: Request, res: Reply<UserResponse>) => {
  const { body: data } = validated(req, updateProfileRequest);

  const id = currentUserId(req);
  if (await User.exists({ email: data.email, _id: { $ne: id } })) {
    const message = 'An account with this email already exists';
    return fail(res, 409, 'ACCOUNT_EXISTS', message, { errors: { email: message } });
  }

  const user = await loadUser(req);
  if (!user) return userNotFound(res);
  // Buyers contact sellers through the store, so a seller account must keep a phone number.
  if ((user as unknown as { role: string }).role === 'seller' && !data.phone) {
    return validationError(res, { phone: 'Phone number is required for seller accounts' });
  }

  // Only the validated fields are copied; role and the rest stay as they are.
  // A new email address hasn't been verified: see emailVerificationController.
  const oldEmail = user.email;
  const emailChanged = data.email !== oldEmail;
  // Sign-in codes go to this address. Changing it takes no password, so it would be a way around them,
  // and a typo would lock the owner out.
  if (emailChanged && user.twoFactorEnabled) {
    const message = 'Turn off two-step sign-in before changing your email address';
    return fail(res, 409, 'CONFLICT', message, { errors: { email: message } });
  }
  user.set(emailChanged ? { ...data, isEmailVerified: false, emailVerifiedAt: undefined } : data);
  // A new email address has its own notification.
  const changed = ['name', 'phone', 'dateOfBirth'].some((field) => user.isModified(field));
  // Which fields, never their values: the log is no copy of the profile.
  const changedFields = ['name', 'phone', 'dateOfBirth'].filter((field) => user.isModified(field));
  const phoneChanged = user.isModified('phone');
  await user.save();
  if (changedFields.length) {
    audit(req, { action: 'user.profile_updated', category: 'user', description: `Profile updated: ${changedFields.join(', ')}`, resourceType: 'user', resourceId: user._id, metadata: { fields: changedFields } });
  }
  if (phoneChanged) {
    audit(req, { action: 'user.phone_changed', category: 'user', description: 'Phone number changed', resourceType: 'user', resourceId: user._id });
  }
  if (emailChanged) {
    await recordAudit(
      req,
      { action: 'user.email_changed', category: 'user', status: 'WARNING', description: 'Email address changed; the new one is not verified yet', resourceType: 'user', resourceId: user._id, metadata: { from: maskEmail(oldEmail), to: maskEmail(data.email) } },
      { critical: true },
    );
  }
  if (changed) await notify(user._id, `profile:${Date.now()}`, profileNotice());
  // To the old address: if this wasn't the owner, that is the inbox they still read.
  if (emailChanged) await sendSecurityAlert(user, 'email_changed', { to: oldEmail });

  res.json({ success: true, message: 'Profile updated', user: userResponse(user) });
};

// ---------- Profile photo ----------

// URL saved in user.avatar. `v` changes with every upload, so browsers can cache each version forever. Saved,
// so it has no API version: routes/assetRoutes.ts serves it whatever the version (docs/API_VERSIONING.md).
const photoUrl = (userId: string) => `${API_BASE}/users/${userId}/photo?v=${Date.now()}`;

// PUT /api/users/profile/photo (also PATCH /api/users/profile/avatar)   body: the image file itself (JPEG, PNG or WebP, max 300 KB)
export const uploadProfilePhoto = async (req: Request, res: Reply<UserResponse>) => {
  const { file, contentType } = validated(req, uploadPhotoRequest).body;

  const user = await loadUser(req);
  if (!user) return userNotFound(res);

  await ProfilePhoto.findOneAndUpdate(
    { user: user._id },
    { data: file, contentType, size: file.length },
    { upsert: true, runValidators: true },
  );
  user.set({ avatar: photoUrl(user._id.toString()) });
  await user.save();
  audit(req, { action: 'user.profile_updated', category: 'user', description: 'Profile picture changed', resourceType: 'user', resourceId: user._id, metadata: { fields: ['avatar'] } });

  res.json({ success: true, message: 'Profile picture updated', user: userResponse(user) });
};

// DELETE /api/users/profile/photo   (also clears a photo that came from Google)
export const removeProfilePhoto = async (req: Request, res: Reply<UserResponse>) => {
  const user = await loadUser(req);
  if (!user) return userNotFound(res);

  await ProfilePhoto.deleteOne({ user: user._id });
  user.set({ avatar: '' });
  await user.save();
  audit(req, { action: 'user.profile_updated', category: 'user', description: 'Profile picture removed', resourceType: 'user', resourceId: user._id, metadata: { fields: ['avatar'] } });

  res.json({ success: true, message: 'Profile picture removed', user: userResponse(user) });
};

// GET /api/users/:userId/photo   (public, like any avatar shown on a website)
export const getProfilePhoto = async (req: Request, res: Response) => {
  const photo = await ProfilePhoto.findOne({ user: validated(req, userPhotoRequest).params.userId });
  if (!photo) return fail(res, 404, 'NOT_FOUND', 'Photo not found');
  // A hydrated document gives a Node Buffer (a lean query would return a BSON Binary).
  const data = Buffer.from(photo.data);

  res.set({
    'Content-Type': photo.contentType,
    'Content-Length': String(data.length),
    // The URL carries a version (?v=), so each version can be cached for good.
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'cross-origin',
  });
  res.send(data);
};

// ---------- Saved addresses ----------

// GET /api/users/addresses
export const getAddresses = async (req: Request, res: Reply<AddressesResponse>) => {
  const user = await loadUser(req, 'addresses');
  if (!user) return userNotFound(res);

  res.json({ success: true, addresses: addressList(user.addresses) });
};

// POST /api/users/addresses
export const addAddress = async (req: Request, res: Reply<SaveAddressResponse>) => {
  const { body: data } = validated(req, addAddressRequest);

  const user = await loadUser(req, 'addresses');
  if (!user) return userNotFound(res);

  if (user.addresses.length >= MAX_ADDRESSES) {
    return fail(res, 400, 'BAD_REQUEST', `You can save up to ${MAX_ADDRESSES} addresses. Delete one to add another.`);
  }

  // The first address is always the default.
  const isDefault = data.isDefault || user.addresses.length === 0;
  user.addresses.push({ ...data, isDefault });
  const added = user.addresses[user.addresses.length - 1];
  if (isDefault) makeDefault(user.addresses, added._id.toString());
  await user.save();

  res.status(201).json({
    success: true,
    message: 'Address saved',
    address: addressJson(added),
    addresses: addressList(user.addresses),
  });
};

// Loads the signed-in user's addresses and the one named in the URL. The address is looked
// up inside that user's own document, which is what proves ownership: another user's
// address id simply isn't found (404, so it doesn't reveal that the id exists).
const findOwnAddress = async (req: Request, addressId: string) => {
  const user = await loadUser(req, 'addresses');
  const address = user?.addresses.id(addressId) ?? null;
  return { user, address };
};

// PUT /api/users/addresses/:addressId
export const updateAddress = async (req: Request, res: Reply<SaveAddressResponse>) => {
  const { params, body: data } = validated(req, updateAddressRequest);
  const { user, address } = await findOwnAddress(req, params.addressId);
  if (!user || !address) return addressNotFound(res);

  // The default can be moved to another address, but not simply switched off.
  const isDefault = data.isDefault || address.isDefault;
  address.set({ ...data, isDefault });
  if (isDefault) makeDefault(user.addresses, address._id.toString());
  await user.save();

  res.json({ success: true, message: 'Address updated', address: addressJson(address), addresses: addressList(user.addresses) });
};

// DELETE /api/users/addresses/:addressId
export const deleteAddress = async (req: Request, res: Reply<AddressesChangedResponse>) => {
  const { user, address } = await findOwnAddress(req, validated(req, addressRequest).params.addressId);
  if (!user || !address) return addressNotFound(res);

  const wasDefault = address.isDefault;
  address.deleteOne();
  // Keep exactly one default while any address is left: promote the newest.
  if (wasDefault && user.addresses.length) {
    makeDefault(user.addresses, sortedAddresses(user.addresses)[0]._id.toString());
  }
  await user.save();

  res.json({ success: true, message: 'Address deleted', addresses: addressList(user.addresses) });
};

// PATCH /api/users/addresses/:addressId/default
export const setDefaultAddress = async (req: Request, res: Reply<AddressesChangedResponse>) => {
  const { user, address } = await findOwnAddress(req, validated(req, addressRequest).params.addressId);
  if (!user || !address) return addressNotFound(res);

  makeDefault(user.addresses, address._id.toString());
  await user.save();

  res.json({ success: true, message: 'Default address updated', addresses: addressList(user.addresses) });
};

// ---------- Password ----------

// PUT /api/users/change-password   body: { currentPassword, newPassword, confirmPassword }
export const changePassword = async (req: Request, res: Reply<ChangePasswordResponse>) => {
  const user = await loadUser(req, '+password');
  if (!user) return userNotFound(res);

  const hasPassword = Boolean(user.password);
  const { body: data } = validated(req, changePasswordRequest);
  if (hasPassword && !data.currentPassword) return validationError(res, { currentPassword: 'Current password is required' });
  if (hasPassword && data.newPassword === data.currentPassword) {
    return validationError(res, { newPassword: 'New password must be different from your current password' });
  }
  if (hasPassword && !(await user.comparePassword(data.currentPassword))) {
    audit(req, { action: 'auth.password_changed', category: 'authentication', status: 'FAILED', description: 'Password change refused: the current password was wrong', resourceType: 'user', resourceId: user._id, metadata: { reason: 'wrong_current_password' } });
    return validationError(res, { currentPassword: 'Current password is incorrect' });
  }

  // The pre-save hook in the User model hashes it with bcrypt; plain text is never stored.
  user.password = data.newPassword;
  user.passwordChangedAt = new Date();
  await user.save();

  // Whoever knew the old password is signed out everywhere; this device stays signed in.
  const signedOut = await revokeAllSessions(user._id, 'password_changed', (req as Request & { user: { sessionId: string } }).user.sessionId);
  // A sign-in with the old password that is still waiting for its code.
  await cancelChallenges(user._id);
  await clearAttempts({ userId: user._id });
  await recordAudit(
    req,
    {
      action: 'auth.password_changed',
      category: 'authentication',
      description: hasPassword ? `Password changed; signed out on ${signedOut} other ${signedOut === 1 ? 'device' : 'devices'}` : 'Password set for the first time',
      resourceType: 'user',
      resourceId: user._id,
      metadata: { firstPassword: !hasPassword, sessionsEnded: signedOut },
    },
    { critical: true },
  );
  await sendSecurityAlert(user, hasPassword ? 'password_changed' : 'password_set', { at: user.passwordChangedAt });
  const others = signedOut ? ` You’ve been signed out on ${signedOut === 1 ? '1 other device' : `${signedOut} other devices`}.` : '';

  res.json({
    success: true,
    message: (hasPassword ? 'Password changed.' : 'Password set. You can now also sign in with your email.') + others,
    signedOutSessions: signedOut,
  });
};
