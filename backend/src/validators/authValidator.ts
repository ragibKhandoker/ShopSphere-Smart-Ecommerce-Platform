import type { AccountType, BusinessType, GoogleLoginRequest, LoginRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { referralToken } from './referralValidator.ts';
import { ALWAYS, email, newPassword, oneLine, optionalPhone, personName, refuseWith, samePassword } from './commonValidator.ts';
import { policyVersionRef } from './legalPageValidator.ts';

// What the sign-up and sign-in endpoints (/api/v1/auth) accept.

const ACCOUNT_TYPES = ['buyer', 'seller'] as const satisfies readonly AccountType[];
export const BUSINESS_TYPES = ['individual', 'company'] as const satisfies readonly BusinessType[];
// Letters (any language, e.g. Bangla), numbers, spaces and a little punctuation.
const SHOP_NAME_RE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'.-]*$/u;

/** "Gadget House BD" -> "gadget-house-bd" (used for the unique shop address). */
export const shopSlug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

/** A shop's name, for seller sign-up and the shop settings page. */
export const shopName = z
  .string('Shop name is required')
  .overwrite(oneLine)
  .min(1, 'Shop name is required')
  .min(3, 'Shop name must be 3–50 characters')
  .max(50, 'Shop name must be 3–50 characters')
  .refine((v) => SHOP_NAME_RE.test(v) && shopSlug(v) !== '', "Use letters, numbers, spaces, & . - or ' only");

export const businessType = z.enum(BUSINESS_TYPES, 'Choose individual or registered business');

// What the ticked box stood for (docs/LEGAL_PAGES.md). The controller compares it with what is published.
const signUpPolicies = z.array(policyVersionRef, 'acceptedPolicies must be a list').max(10, 'acceptedPolicies has too many entries').optional();

// POST /api/v1/auth/register
// The role comes only from accountType (buyer -> customer, seller -> seller), never admin: a `role`
// in the body is refused, like any other field that isn't listed here.
export const registerRequest = {
  body: z
    .strictObject({
      name: personName,
      email,
      password: newPassword('Password is required'),
      confirmPassword: z.string('Please confirm your password').min(1, 'Please confirm your password'),
      // Must be chosen on the form ("customer" is the same as buyer). Never guessed.
      accountType: z.preprocess(
        (v) => (v === 'customer' ? 'buyer' : v),
        z.enum(ACCOUNT_TYPES, 'Choose an account type: customer or seller'),
      ),
      phone: optionalPhone,
      shopName: shopName.optional(),
      businessType: businessType.default('individual'),
      referralToken,
      acceptedPolicies: signUpPolicies,
    })
    .refine(...samePassword('password', 'Passwords don’t match'))
    .refine((form) => form.accountType !== 'seller' || form.phone !== '', {
      error: 'Phone number is required for seller accounts',
      path: ['phone'],
      ...ALWAYS,
    })
    .refine((form) => form.accountType !== 'seller' || form.shopName !== undefined, {
      error: 'Shop name is required',
      path: ['shopName'],
      ...ALWAYS,
    })
    // confirmPassword was only needed for the check above, so it isn't passed on.
    .transform(({ name, email, password, accountType, phone, shopName = '', businessType, referralToken, acceptedPolicies }) => ({
      name,
      email,
      password,
      accountType,
      phone,
      referralToken,
      acceptedPolicies,
      seller: accountType === 'seller' ? { shopName, slug: shopSlug(shopName), businessType } : undefined,
    })),
};

// POST /api/v1/auth/login
export const loginRequest = {
  body: z.strictObject({
    email,
    // Only checked against the account: old passwords may not follow today's rules.
    password: z.string('Password is required').min(1, 'Password is required'),
    // "Keep me signed in" is on unless the form explicitly turned it off.
    remember: z.boolean('remember must be true or false').default(true),
    // The option chosen on the sign-in form. It narrows who may sign in and never grants a role.
    loginAs: z.enum(['customer', 'seller', 'admin'], 'loginAs must be customer, seller or admin').optional(),
  }) satisfies z.ZodType<LoginRequest>,
};

/** A new seller's shop, for sign-up with Google: the rest comes from the Google account. */
const googleSeller = z
  .strictObject({
    shopName,
    phone: optionalPhone.unwrap().refine((v) => v !== '', 'Phone number is required for seller accounts'),
    businessType: businessType.default('individual'),
    acceptedPolicies: signUpPolicies,
  })
  .transform(({ phone, acceptedPolicies, ...shop }) => ({ phone, acceptedPolicies, shop: { ...shop, slug: shopSlug(shop.shopName) } }));

// POST /api/v1/auth/google   (the token itself is verified with Google, see googleAuthController)
export const googleLoginRequest = {
  body: z.strictObject({
    credential: z.string('Missing Google credential').min(1, 'Missing Google credential').max(8192, 'This Google credential is not valid'),
    referralToken,
    // The option chosen on the form. The most it can lead to is a seller account that waits for approval, never an admin.
    loginAs: z.enum(['customer', 'seller'], 'loginAs must be customer or seller').optional(),
    seller: googleSeller.optional(),
  }) satisfies z.ZodType<unknown, GoogleLoginRequest>,
};

const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// DELETE /api/v1/auth/sessions/:id
export const sessionRequest = {
  params: z.object({
    id: z.string('Session not found').refine((v) => SESSION_ID_RE.test(v), { error: 'Session not found', ...refuseWith('NOT_FOUND', 404) }),
  }),
};
