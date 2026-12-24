import type { BusinessInfo } from '@shopsphere/shared';
import * as z from 'zod';
import { BUSINESS_FIELDS } from '../models/BusinessInfo.ts';
import { EMAIL_RE, plainText } from './commonValidator.ts';

// The business details (docs/LEGAL_PAGES.md). Every field may be empty: '' means "not decided yet".

const text = (name: keyof BusinessInfo, label: string) => plainText(label, 0, BUSINESS_FIELDS[name]).default('');
const emailOrEmpty = (name: keyof BusinessInfo) => text(name, 'Email').refine((v) => !v || EMAIL_RE.test(v), 'Please enter a valid email address');

/** A profile on that network, over https. */
const profile = (name: keyof BusinessInfo, label: string, hosts: string[]) =>
  text(name, label).refine((v) => {
    if (!v) return true;
    const url = URL.parse(v);
    return url !== null && url.protocol === 'https:' && !url.username && hosts.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));
  }, `Enter an https address on ${hosts[0]}`);

// PUT /api/v1/admin/business-info
export const businessInfoRequest = {
  body: z.strictObject({
    contactEmail: emailOrEmpty('contactEmail'),
    contactPhone: text('contactPhone', 'Phone').refine((v) => !v || /^\+?[\d\s()-]{3,40}$/.test(v), 'Use digits, spaces, + and - only'),
    contactAddress: text('contactAddress', 'Address'),
    supportHours: text('supportHours', 'Support hours'),
    facebookUrl: profile('facebookUrl', 'Facebook', ['facebook.com', 'fb.com']),
    instagramUrl: profile('instagramUrl', 'Instagram', ['instagram.com']),
    youtubeUrl: profile('youtubeUrl', 'YouTube', ['youtube.com']),
    xUrl: profile('xUrl', 'X', ['x.com', 'twitter.com']),
    businessIdentity: text('businessIdentity', 'Business name and registration'),
    privacyEmail: emailOrEmpty('privacyEmail'),
    governingLaw: text('governingLaw', 'Governing law'),
    returnShipping: text('returnShipping', 'Return delivery cost'),
    nonReturnableItems: text('nonReturnableItems', 'Items that can’t be returned'),
    refundTiming: text('refundTiming', 'Refund time'),
    sellerPayoutTerms: text('sellerPayoutTerms', 'Seller payouts'),
    prohibitedProducts: text('prohibitedProducts', 'Prohibited products'),
  }) satisfies z.ZodType<BusinessInfo>,
};
