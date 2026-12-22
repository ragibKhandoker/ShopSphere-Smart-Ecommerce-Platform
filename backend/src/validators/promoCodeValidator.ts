import type { SavePromoCodeRequest, SetPromoCodeStatusRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { WELCOME_CODE_PREFIX } from '../config/couponConfig.ts';
import { COUPON_TYPES } from '../models/Coupon.ts';
import { PROMO_FILTERS } from '../services/promoCodes.ts';
import { ALWAYS, choice, idInUrl, lineOfText, objectId, paging, searchText } from './commonValidator.ts';

// What /api/v1/admin/promo-codes accepts (docs/COUPONS.md).

const CODE = 'The code must be 4–30 letters, digits or dashes';
const MAX_TAKA = 1_000_000;

const whole = (label: string, min: number, max: number) => {
  const message = `${label} must be a whole number from ${min.toLocaleString('en-IN')} to ${max.toLocaleString('en-IN')}`;
  return z.number(message).int(message).min(min, message).max(max, message);
};
const date = (message: string) => z.iso.date(message).nullable();
const ids = (label: string) =>
  z
    .array(objectId(`Please choose ${label} from the list`), `Please choose ${label} from the list`)
    .max(100, `You can choose up to 100 ${label}`)
    .transform((list) => [...new Set(list)]);

const form = z
  .strictObject({
    code: z
      .string('Please enter a code')
      .overwrite((v) => v.replace(/\s+/g, '').toUpperCase())
      .min(1, 'Please enter a code')
      .regex(/^[A-Z0-9-]{4,30}$/, CODE)
      .refine((v) => !v.startsWith(WELCOME_CODE_PREFIX), `Codes starting with ${WELCOME_CODE_PREFIX} are for new members`),
    description: lineOfText('The description', { max: 200 }),
    type: z.enum(COUPON_TYPES, 'Please choose a discount type'),
    value: z.number('Please enter the discount').int('The discount must be a whole number'),
    maxDiscount: whole('Maximum discount', 1, MAX_TAKA).nullable(),
    minPurchase: whole('Minimum purchase', 0, MAX_TAKA),
    usageLimit: whole('Total usage limit', 1, MAX_TAKA).nullable(),
    perCustomerLimit: whole('Limit per customer', 1, 1000).nullable(),
    newCustomersOnly: z.boolean('Choose who can use the code'),
    startDate: date('Please enter a valid start date'),
    endDate: date('Please enter a valid end date'),
    enabled: z.boolean('Choose whether the code is switched on'),
    categories: ids('categories'),
    products: ids('products'),
    sellers: ids('sellers'),
  })
  .superRefine(({ type, value }, ctx) => {
    if (type === 'percentage' && !(value >= 1 && value <= 100)) ctx.addIssue({ code: 'custom', path: ['value'], message: 'The discount must be from 1% to 100%' });
    if (type === 'fixed' && !(value >= 1 && value <= MAX_TAKA)) ctx.addIssue({ code: 'custom', path: ['value'], message: 'The discount must be at least ৳1' });
  })
  .refine(({ startDate, endDate }) => !startDate || !endDate || endDate >= startDate, { error: 'The end date can’t be before the start date', path: ['endDate'], ...ALWAYS })
  // What doesn't belong to the type isn't kept.
  .transform((f) => ({ ...f, value: f.type === 'free_shipping' ? 0 : f.value, maxDiscount: f.type === 'percentage' ? f.maxDiscount : null })) satisfies z.ZodType<SavePromoCodeRequest>;

const params = z.object({ id: idInUrl('Promo code not found', 'NOT_FOUND', 404) });

// GET and DELETE /api/v1/admin/promo-codes/:id
export const promoCodeRequest = { params };

// GET /api/v1/admin/promo-codes
export const listPromoCodesRequest = {
  query: z.object({ status: choice('status', PROMO_FILTERS, 'all'), search: searchText, ...paging(20) }),
};

// POST /api/v1/admin/promo-codes
export const createPromoCodeRequest = { body: form };

// PUT /api/v1/admin/promo-codes/:id
export const updatePromoCodeRequest = { params, body: form };

// PATCH /api/v1/admin/promo-codes/:id/status
export const promoCodeStatusRequest = {
  params,
  body: z.strictObject({ enabled: z.boolean('enabled must be true or false') }) satisfies z.ZodType<SetPromoCodeStatusRequest>,
};

// GET /api/v1/admin/promo-codes/:id/analytics
export const promoCodeAnalyticsRequest = { params, query: z.object(paging(20)) };
