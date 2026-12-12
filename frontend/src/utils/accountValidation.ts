// Client-side checks for the My Account forms. They mirror the backend rules in
// backend/src/validators/accountValidator.ts so mistakes show up before a request is sent;
// the backend still validates everything again.
import { ApiError } from '../api/client.js';
import { PASSWORD_RULES } from '../components/auth/PasswordStrength.jsx';
import type { AddressInput, FieldErrors, PasswordInput, ProfileInput } from '../types/account.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const BD_PHONE_RE = /^(?:\+?88)?01[3-9]\d{8}$/;
const INTL_PHONE_RE = /^\+?\d{7,15}$/;
const BD_POSTAL_RE = /^\d{4}$/;
const POSTAL_RE = /^[A-Za-z0-9][A-Za-z0-9 -]{1,10}$/;
const UNSAFE = /[<>{}$]/;

const squash = (v: string) => v.trim().replace(/\s+/g, ' ');
const phoneDigits = (v: string) => v.replace(/[\s-]/g, '');

const nameError = (value: string, label: string) => {
  const v = squash(value);
  if (!v) return `${label} is required`;
  if (v.length < 2 || v.length > 60) return `${label} must be 2–60 characters`;
  if (UNSAFE.test(v)) return `${label} contains invalid characters`;
  return undefined;
};

const clean = (errors: FieldErrors) =>
  Object.fromEntries(Object.entries(errors).filter(([, v]) => v)) as FieldErrors;

export const MIN_AGE = 13;
export const MAX_AGE = 120;

/** The same day `years` ago, as YYYY-MM-DD. */
export const yearsAgo = (years: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d.toISOString().slice(0, 10);
};

// The date box only gives dates that exist, or ''.
const dateOfBirthError = (value: string) => {
  if (!value) return undefined;
  if (value > yearsAgo(0)) return 'Date of birth can’t be in the future';
  if (value < yearsAgo(MAX_AGE)) return 'Please enter a valid date of birth';
  return value > yearsAgo(MIN_AGE) ? `You must be at least ${MIN_AGE} years old` : undefined;
};

export function validateProfile(p: ProfileInput): FieldErrors {
  const email = p.email.trim();
  const phone = phoneDigits(p.phone);

  return clean({
    name: nameError(p.name, 'Full name'),
    email: !email ? 'Email is required' : EMAIL_RE.test(email) ? undefined : 'Please enter a valid email address',
    phone: phone && !BD_PHONE_RE.test(phone) ? 'Please enter a valid Bangladeshi mobile number (e.g. 017XXXXXXXX)' : undefined,
    dateOfBirth: dateOfBirthError(p.dateOfBirth),
  });
}

export function validateAddress(a: AddressInput): FieldErrors {
  const inBangladesh = squash(a.country).toLowerCase() === 'bangladesh';
  const phone = phoneDigits(a.phone);
  const street = squash(a.street);
  const postal = a.postalCode.trim();

  const place = (value: string, label: string) => {
    const v = squash(value);
    if (!v) return `${label} is required`;
    if (v.length < 2 || v.length > 60) return `${label} must be 2–60 characters`;
    if (UNSAFE.test(v) || /\d/.test(v)) return `${label} contains invalid characters`;
    return undefined;
  };

  return clean({
    fullName: nameError(a.fullName, 'Full name'),
    phone: !phone
      ? 'Phone number is required'
      : inBangladesh
        ? BD_PHONE_RE.test(phone)
          ? undefined
          : 'Please enter a valid Bangladeshi mobile number (e.g. 017XXXXXXXX)'
        : INTL_PHONE_RE.test(phone)
          ? undefined
          : 'Please enter a valid phone number',
    street: !street
      ? 'Street address is required'
      : street.length < 5 || street.length > 200
        ? 'Street address must be 5–200 characters'
        : UNSAFE.test(street)
          ? 'Street address contains invalid characters'
          : undefined,
    city: place(a.city, 'City'),
    state: place(a.state, 'State / District'),
    country: place(a.country, 'Country'),
    postalCode: !postal
      ? 'Postal code is required'
      : inBangladesh
        ? BD_POSTAL_RE.test(postal)
          ? undefined
          : 'Bangladeshi postal codes have 4 digits (e.g. 1207)'
        : POSTAL_RE.test(postal)
          ? undefined
          : 'Please enter a valid postal code',
  });
}

export function validatePassword(p: PasswordInput, hasPassword: boolean): FieldErrors {
  const unmet = (PASSWORD_RULES as { label: string; test: (s: string) => boolean }[]).filter((r) => !r.test(p.newPassword));
  return clean({
    currentPassword: hasPassword && !p.currentPassword ? 'Current password is required' : undefined,
    newPassword: !p.newPassword
      ? 'New password is required'
      : unmet.length
        ? `Password needs: ${unmet.map((r) => r.label.toLowerCase()).join(', ')}`
        : hasPassword && p.newPassword === p.currentPassword
          ? 'New password must be different from your current password'
          : undefined,
    confirmPassword: !p.confirmPassword
      ? 'Please confirm your new password'
      : p.confirmPassword !== p.newPassword
        ? 'Passwords do not match'
        : undefined,
  });
}

/** Turns a failed API call into a form-level message and per-field errors. */
export function readApiError(err: unknown): { message: string; fields: FieldErrors } {
  if (err instanceof ApiError) {
    return { message: err.message, fields: ((err as { errors?: FieldErrors }).errors ?? {}) as FieldErrors };
  }
  return { message: 'Could not reach the server. Check your connection and try again.', fields: {} };
}
