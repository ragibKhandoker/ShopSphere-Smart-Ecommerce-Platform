import type { AddressType, ChangePasswordRequest, SaveAddressRequest, UpdateUserRequest, VerifyEmailCodeRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { MAX_PHOTO_BYTES, type PhotoType } from '../models/ProfilePhoto.ts';
import { ADDRESS_TYPES } from '../models/User.js';
import {
  ALWAYS,
  PHONE_MESSAGE,
  PHONE_RE,
  email,
  emailCode,
  idInUrl,
  newPassword,
  optionalPhone,
  personName,
  phoneDigits,
  refuseWith,
  requiredLine,
  samePassword,
} from './commonValidator.ts';

// What the My Account endpoints (/api/v1/users) accept. The user is never part of a request: it is
// always the signed-in one.

// ---------- Profile ----------

/** Youngest age a date of birth is accepted for. */
export const MIN_AGE = 13;
const MAX_AGE = 120;

/** The same day `years` ago, as YYYY-MM-DD. */
const yearsAgo = (years: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
};

const BAD_BIRTH_DATE = 'Please enter a valid date of birth';

const dateOfBirthError = (value: string) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  // 2001-02-30 would silently become 2 March: compare with what was typed.
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value || value < yearsAgo(MAX_AGE)) {
    return BAD_BIRTH_DATE;
  }
  if (value > new Date().toISOString().slice(0, 10)) return 'Date of birth can’t be in the future';
  return value > yearsAgo(MIN_AGE) ? `You must be at least ${MIN_AGE} years old` : '';
};

const profileFields = {
  name: personName,
  email,
  phone: optionalPhone,
  // YYYY-MM-DD; '' removes it; left out: unchanged.
  dateOfBirth: z
    .string(BAD_BIRTH_DATE)
    .trim()
    .superRefine((value, ctx) => {
      const problem = value && dateOfBirthError(value);
      if (problem) ctx.addIssue(problem);
    })
    .optional(),
};

/** The profile rules for data that is already saved, which has more fields than the form. */
export const savedProfile = z.object(profileFields);

// PUT /api/v1/users/profile
// Only these fields can be changed here: a role, a password or anything else is refused.
export const updateProfileRequest = {
  body: z.strictObject(profileFields) satisfies z.ZodType<UpdateUserRequest>,
};

// POST /api/v1/users/profile/email/verify
export const verifyEmailCodeRequest = {
  body: z.strictObject({ code: emailCode }) satisfies z.ZodType<VerifyEmailCodeRequest>,
};

// ---------- Profile photo ----------

// The real type comes from the file's first bytes, never from the client's Content-Type.
const photoType = (file: Buffer): PhotoType | null => {
  if (file.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (file.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (file.toString('latin1', 0, 4) === 'RIFF' && file.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
};

// PUT /api/v1/users/profile/photo and PATCH /api/v1/users/profile/avatar   The body is the image file itself.
export const uploadPhotoRequest = {
  body: z
    .custom<Buffer>((v) => Buffer.isBuffer(v) && v.length > 0, {
      error: 'Please choose a JPG, PNG or WebP image',
      abort: true,
      ...refuseWith('INVALID_UPLOAD'),
    })
    .refine((file) => file.length <= MAX_PHOTO_BYTES, {
      error: 'Image is too large. The limit is 300 KB.',
      ...refuseWith('IMAGE_TOO_LARGE', 413),
    })
    .refine((file) => photoType(file) !== null, {
      error: 'This file is not a JPG, PNG or WebP image',
      ...refuseWith('UNSUPPORTED_IMAGE_TYPE'),
    })
    .transform((file) => ({ file, contentType: photoType(file)! })),
};

// GET /api/users/:userId/photo
export const userPhotoRequest = {
  params: z.object({ userId: idInUrl('Photo not found', 'NOT_FOUND', 404) }),
};

// ---------- Addresses ----------

// Other countries: + and 7 to 15 digits.
const INTL_PHONE_RE = /^\+?\d{7,15}$/;
const POSTAL_RE = /^[A-Za-z0-9][A-Za-z0-9 -]{1,10}$/;
const BD_POSTAL_RE = /^\d{4}$/;
const BAD_ADDRESS_TYPE = 'Address type must be Home, Office or Other';

const placeName = (label: string) =>
  requiredLine(label, { min: 2, max: 60 }).refine((v) => !/\d/.test(v), `${label} contains invalid characters`);

const addressFields = {
  fullName: personName,
  phone: phoneDigits('Phone number is required').min(1, 'Phone number is required'),
  street: requiredLine('Street address', { min: 5, max: 200 }),
  city: placeName('City'),
  state: placeName('State / District'),
  postalCode: z
    .string('Postal code is required')
    .overwrite((v) => v.trim().toUpperCase())
    .min(1, 'Postal code is required'),
  // Left empty: Bangladesh.
  country: z.preprocess((v) => (typeof v === 'string' && !v.trim() ? undefined : v), placeName('Country').default('Bangladesh')),
  type: z.preprocess(
    (v) => (typeof v === 'string' ? v.toLowerCase() : v),
    z.enum(ADDRESS_TYPES as [AddressType, ...AddressType[]], BAD_ADDRESS_TYPE).default('home'),
  ),
  isDefault: z.boolean('isDefault must be true or false').default(false),
};

/** Phone numbers and postal codes are written differently in other countries. */
const localRules = <S extends z.ZodType<SaveAddressRequest>>(address: S) =>
  address.superRefine(({ country, phone, postalCode }, ctx) => {
    const inBangladesh = typeof country !== 'string' || country.toLowerCase() === 'bangladesh';
    const problem = (field: string, message: string) => ctx.addIssue({ code: 'custom', path: [field], message });
    if (typeof phone === 'string' && !(inBangladesh ? PHONE_RE : INTL_PHONE_RE).test(phone)) {
      problem('phone', inBangladesh ? PHONE_MESSAGE : 'Please enter a valid phone number');
    }
    if (typeof postalCode === 'string' && !(inBangladesh ? BD_POSTAL_RE : POSTAL_RE).test(postalCode)) {
      problem('postalCode', inBangladesh ? 'Bangladeshi postal codes have 4 digits (e.g. 1207)' : 'Please enter a valid postal code');
    }
  }, ALWAYS);

/** The address rules for one that is already saved, which has more fields than the form. */
export const savedAddress = localRules(z.object(addressFields));

const address = localRules(z.strictObject(addressFields));
const addressParams = z.object({ addressId: idInUrl('Address not found', 'NOT_FOUND', 404) });

// POST /api/v1/users/addresses
export const addAddressRequest = { body: address };

// PUT /api/v1/users/addresses/:addressId
export const updateAddressRequest = { params: addressParams, body: address };

// DELETE /api/v1/users/addresses/:addressId and PATCH /api/v1/users/addresses/:addressId/default
export const addressRequest = { params: addressParams };

// ---------- Password ----------

// PUT /api/v1/users/change-password
// Accounts created with Google have no password yet: whether the current one is needed (and differs
// from the new one) is checked in the controller, which knows the account.
export const changePasswordRequest = {
  body: z
    .strictObject({
      currentPassword: z.string('Current password is required').default(''),
      newPassword: newPassword('New password is required'),
      confirmPassword: z.string('Please confirm your new password').min(1, 'Please confirm your new password'),
    })
    .refine(...samePassword('newPassword', 'Passwords do not match')) satisfies z.ZodType<ChangePasswordRequest>,
};
