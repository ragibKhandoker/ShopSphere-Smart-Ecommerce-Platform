import type { BannerPlacement, SubscribeRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { BANNER_PLACEMENTS } from '../models/Banner.js';
import { email, lineOfText, optionalInUrl, requiredLine, webLink } from './commonValidator.ts';

// The home page's content: banners, testimonials and the newsletter.

const placement = z.enum(
  BANNER_PLACEMENTS as [BannerPlacement, ...BannerPlacement[]],
  `placement must be one of: ${BANNER_PLACEMENTS.join(', ')}`,
);

// GET /api/v1/banners
export const listBannersRequest = { query: z.object({ placement: optionalInUrl(placement.optional()) }) };

/** Text that keeps its line breaks, e.g. a banner's two-line title. */
const paragraph = (label: string, min: number, max: number) =>
  z
    .string(`${label} is required`)
    .trim()
    .min(1, `${label} is required`)
    .min(min, `${label} must be ${min}–${max} characters`)
    .max(max, `${label} must be ${min}–${max} characters`)
    .refine((v) => !/[<>{}$]/.test(v), `${label} contains invalid characters`);

const active = z.boolean('active must be true or false').optional();

// POST /api/v1/banners
export const createBannerRequest = {
  body: z.strictObject({
    placement,
    tag: lineOfText('Tag', { max: 60 }).optional(),
    title: paragraph('Title', 2, 120),
    subtitle: lineOfText('Subtitle', { max: 200 }).optional(),
    cta: lineOfText('Button text', { max: 40 }).optional(),
    category: lineOfText('Category', { max: 80 }).toLowerCase().optional(),
    image: webLink('Enter an image link starting with https://'),
    theme: z.enum(['light', 'dark'], 'Theme must be light or dark').optional(),
    active,
    order: z.number('Order must be a whole number').int('Order must be a whole number').min(0, 'Order can’t be negative').optional(),
  }),
};

const RATING = 'Rating must be a number from 1 to 5';

// POST /api/v1/testimonials
export const createTestimonialRequest = {
  body: z.strictObject({
    name: requiredLine('Name', { min: 2, max: 60 }),
    location: lineOfText('Location', { max: 80 }).optional(),
    rating: z.number(RATING).min(1, RATING).max(5, RATING).optional(),
    text: paragraph('Review', 5, 1000),
    product: lineOfText('Product', { max: 120 }).optional(),
    active,
  }),
};

// POST /api/v1/newsletter
export const subscribeRequest = {
  body: z.strictObject({ email }) satisfies z.ZodType<SubscribeRequest>,
};
