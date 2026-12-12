// Input validation & sanitising for the My Account endpoints (/api/users).
// Same contract as authValidator.js: each validator returns { data, errors }, where `data`
// holds only the allowed, cleaned fields and `errors` maps field name -> message.
import { ADDRESS_TYPES } from '../models/User.js';
import { EMAIL_RE, PHONE_RE, passwordIssues } from './authValidator.js';

type Body = Record<string, unknown>;
type Errors = Record<string, string>;

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const clean = (v: unknown) => str(v).trim().replace(/\s+/g, ' ');
const normalizePhone = (v: unknown) => str(v).replace(/[\s-]/g, '');

// Characters that have no place in a name or address and are common in injection attempts.
const UNSAFE = /[<>{}$]/;
// Other countries: + and 7 to 15 digits.
const INTL_PHONE_RE = /^\+?\d{7,15}$/;
const POSTAL_RE = /^[A-Za-z0-9][A-Za-z0-9 -]{1,10}$/;
const BD_POSTAL_RE = /^\d{4}$/;

const checkName = (name: string, label: string, errors: Errors, key: string) => {
  if (!name) errors[key] = `${label} is required`;
  else if (name.length < 2 || name.length > 60) errors[key] = `${label} must be 2–60 characters`;
  else if (UNSAFE.test(name)) errors[key] = `${label} contains invalid characters`;
};

/** Youngest age a date of birth is accepted for. */
export const MIN_AGE = 13;
const MAX_AGE = 120;

/** The same day `years` ago, as YYYY-MM-DD. */
const yearsAgo = (years: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
};

const dateOfBirthError = (value: string) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  // 2001-02-30 would silently become 2 March: compare with what was typed.
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value || value < yearsAgo(MAX_AGE)) {
    return 'Please enter a valid date of birth';
  }
  if (value > new Date().toISOString().slice(0, 10)) return 'Date of birth can’t be in the future';
  return value > yearsAgo(MIN_AGE) ? `You must be at least ${MIN_AGE} years old` : '';
};

export interface ProfileInput {
  name: string;
  email: string;
  phone: string;
  /** Only present when it was sent: clients that don't know the field leave it as it is. */
  dateOfBirth?: string;
}

// PUT /api/users/profile. Only these fields can ever be changed here: role, password,
// avatar (uploaded separately), addresses and anything else in the body are ignored.
export const validateProfile = (body: Body = {}) => {
  const data: ProfileInput = {
    name: clean(body.name),
    email: str(body.email).trim().toLowerCase(),
    phone: normalizePhone(body.phone),
  };
  if (body.dateOfBirth !== undefined) data.dateOfBirth = str(body.dateOfBirth).trim();
  const errors: Errors = {};

  checkName(data.name, 'Full name', errors, 'name');

  if (!data.email) errors.email = 'Email is required';
  else if (!EMAIL_RE.test(data.email) || data.email.length > 254) errors.email = 'Please enter a valid email address';

  if (data.phone && !PHONE_RE.test(data.phone)) {
    errors.phone = 'Please enter a valid Bangladeshi mobile number (e.g. 017XXXXXXXX)';
  }

  if (data.dateOfBirth) {
    const error = dateOfBirthError(data.dateOfBirth);
    if (error) errors.dateOfBirth = error;
  } else if (body.dateOfBirth && typeof body.dateOfBirth !== 'string') {
    errors.dateOfBirth = 'Please enter a valid date of birth';
  }

  return { data, errors };
};

export type AddressType = 'home' | 'office' | 'other';

export interface AddressInput {
  fullName: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  type: AddressType;
  isDefault: boolean;
}

// POST /api/users/addresses and PUT /api/users/addresses/:addressId
export const validateAddress = (body: Body = {}) => {
  const rawType = str(body.type).toLowerCase();
  const data: AddressInput = {
    fullName: clean(body.fullName),
    phone: normalizePhone(body.phone),
    street: clean(body.street),
    city: clean(body.city),
    state: clean(body.state),
    postalCode: str(body.postalCode).trim().toUpperCase(),
    country: clean(body.country) || 'Bangladesh',
    type: (ADDRESS_TYPES as string[]).includes(rawType) ? (rawType as AddressType) : 'home',
    isDefault: body.isDefault === true,
  };
  const errors: Errors = {};
  const inBangladesh = data.country.toLowerCase() === 'bangladesh';

  checkName(data.fullName, 'Full name', errors, 'fullName');

  if (!data.phone) errors.phone = 'Phone number is required';
  else if (inBangladesh ? !PHONE_RE.test(data.phone) : !INTL_PHONE_RE.test(data.phone)) {
    errors.phone = inBangladesh
      ? 'Please enter a valid Bangladeshi mobile number (e.g. 017XXXXXXXX)'
      : 'Please enter a valid phone number';
  }

  if (!data.street) errors.street = 'Street address is required';
  else if (data.street.length < 5 || data.street.length > 200) errors.street = 'Street address must be 5–200 characters';
  else if (UNSAFE.test(data.street)) errors.street = 'Street address contains invalid characters';

  for (const [key, label] of [
    ['city', 'City'],
    ['state', 'State / District'],
    ['country', 'Country'],
  ] as const) {
    const value = data[key];
    if (!value) errors[key] = `${label} is required`;
    else if (value.length < 2 || value.length > 60) errors[key] = `${label} must be 2–60 characters`;
    else if (UNSAFE.test(value) || /\d/.test(value)) errors[key] = `${label} contains invalid characters`;
  }

  if (!data.postalCode) errors.postalCode = 'Postal code is required';
  else if (inBangladesh ? !BD_POSTAL_RE.test(data.postalCode) : !POSTAL_RE.test(data.postalCode)) {
    errors.postalCode = inBangladesh ? 'Bangladeshi postal codes have 4 digits (e.g. 1207)' : 'Please enter a valid postal code';
  }

  if (body.type !== undefined && !(ADDRESS_TYPES as string[]).includes(rawType)) {
    errors.type = 'Address type must be Home, Office or Other';
  }

  return { data, errors };
};

export interface PasswordInput {
  currentPassword: string;
  newPassword: string;
}

// PUT /api/users/change-password
// `hasPassword` is false for accounts created with Google that have never set one:
// they set a first password without a current one.
export const validatePasswordChange = (body: Body = {}, hasPassword = true) => {
  const currentPassword = str(body.currentPassword);
  const newPassword = str(body.newPassword);
  const confirmPassword = str(body.confirmPassword);
  const errors: Errors = {};

  if (hasPassword && !currentPassword) errors.currentPassword = 'Current password is required';

  if (!newPassword) errors.newPassword = 'New password is required';
  else if (newPassword.length > 128) errors.newPassword = 'Password must be at most 128 characters';
  else {
    const issues: string[] = passwordIssues(newPassword);
    if (issues.length) errors.newPassword = `Password must contain ${issues.join(', ')}`;
    else if (hasPassword && newPassword === currentPassword) {
      errors.newPassword = 'New password must be different from your current password';
    }
  }

  if (!confirmPassword) errors.confirmPassword = 'Please confirm your new password';
  else if (newPassword && confirmPassword !== newPassword) errors.confirmPassword = 'Passwords do not match';

  return { data: { currentPassword, newPassword } satisfies PasswordInput, errors };
};
