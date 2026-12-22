import type { SaveConsentRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { choice, optionalInUrl, refuseWith } from './commonValidator.ts';

// Cookie consent (docs/COOKIE_CONSENT.md). Only four choices, a random id and the policy version are accepted:
// nothing that could identify a person.

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const CONSENT_ID = 'The consent id must be a random UUID made by the browser';
const consentId = z.string(CONSENT_ID).regex(UUID_V4, CONSENT_ID).toLowerCase();
const VERSION = 'The policy version must be 1–20 letters, numbers, dots or dashes';
const version = z.string(VERSION).regex(/^[\w.-]{1,20}$/, VERSION);
const yesNo = (name: string) => z.boolean(`${name} must be true or false`);

// POST /api/v1/consent
export const saveConsentRequest = {
  body: z.strictObject({
    consentId,
    version,
    functional: yesNo('functional'),
    analytics: yesNo('analytics'),
    marketing: yesNo('marketing'),
  } satisfies Record<keyof SaveConsentRequest, z.ZodType>),
};

// GET /api/v1/consent/:consentId   A malformed id looks the same as an unknown one.
export const consentRequest = {
  params: z.object({
    consentId: z
      .string('Consent record not found')
      .refine((v) => UUID_V4.test(v), { error: 'Consent record not found', ...refuseWith('NOT_FOUND', 404) })
      .toLowerCase(),
  }),
};

export const CONSENT_PAGE_SIZES = [10, 20, 50, 100] as const;
const SIZE = `limit must be one of ${CONSENT_PAGE_SIZES.join(', ')}`;
const PAGE = 'page must be a whole number from 1';
const category = (name: string) => optionalInUrl(z.enum(['functional', 'analytics', 'marketing'], `${name} must be functional, analytics or marketing`).optional());

// GET /api/v1/admin/consent
export const listConsentRequest = {
  query: z.object({
    search: optionalInUrl(
      z
        .string('search must be the start of a consent id')
        .trim()
        .toLowerCase()
        .regex(/^[0-9a-f-]{4,36}$/, 'Search with at least 4 characters of a consent id (0–9, a–f)')
        .optional(),
    ),
    status: choice('status', ['all', 'accepted_all', 'rejected_optional', 'customized'], 'all'),
    version: optionalInUrl(version.optional()),
    granted: category('granted'),
    denied: category('denied'),
    sortBy: choice('sortBy', ['consentedAt', 'createdAt'], 'consentedAt'),
    sortOrder: choice('sortOrder', ['asc', 'desc'], 'desc'),
    page: optionalInUrl(z.string(PAGE).regex(/^0*[1-9]\d{0,4}$/, PAGE).transform(Number).default(1)),
    limit: optionalInUrl(
      z
        .string(SIZE)
        .refine((v) => (CONSENT_PAGE_SIZES as readonly number[]).includes(Number(v)), SIZE)
        .transform(Number)
        .default(20),
    ),
  }),
};
export type ConsentFilters = z.output<typeof listConsentRequest.query>;
