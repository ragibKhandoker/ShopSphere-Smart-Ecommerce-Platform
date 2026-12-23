import * as z from 'zod';
import { PRICE_REVIEW_ACTIONS, PRICE_REVIEW_STATUSES, PRICE_RISK_LEVELS } from '../models/PriceAnomaly.ts';
import { dayInUrl, idInUrl, objectId, oneLine, optionalInUrl, paging, withoutTags } from './commonValidator.ts';

// Odd-price detection (docs/PRICE_ANOMALY.md). Strict: unknown fields are refused, so a client can never send a risk
// score, a level or a status: every analysis is made on the server.

const clean = (v: string) => oneLine(withoutTags(v));
const PRICE = 'Enter a price from ৳0 to ৳1,00,00,00,000';

/** POST /price-anomaly/analyze */
export const analyzeRequest = {
  body: z.strictObject({
    title: z.string('Enter the product name').overwrite(clean).min(1, 'Enter the product name').max(200, 'The product name can be at most 200 characters'),
    category: z.string('Choose a category').trim().toLowerCase().min(1, 'Choose a category').max(80, 'Choose a category from the list'),
    brand: z.string('The brand must be a text').overwrite(clean).max(80, 'The brand can be at most 80 characters').optional(),
    brandId: objectId('brandId must be a brand id').nullable().optional(),
    // 0 is accepted here and reported as an invalid price; negative or absurd values are refused.
    price: z.number(PRICE).finite(PRICE).min(0, PRICE).max(1e9, PRICE),
    oldPrice: z.number('Enter a valid regular price').finite().min(0).max(1e9).nullable().optional(),
    highlights: z.array(z.string('Each highlight must be a text').overwrite(clean).max(120), 'highlights must be a list').max(8).optional(),
    productId: objectId('productId must be a product id').optional(),
  }),
};

/** GET /admin/price-anomaly */
export const listRequest = {
  query: z.strictObject({
    status: optionalInUrl(z.enum(['open', 'all', ...PRICE_REVIEW_STATUSES], 'Unknown status').default('open')),
    riskLevel: optionalInUrl(z.enum(PRICE_RISK_LEVELS, 'Unknown risk level').optional()),
    category: optionalInUrl(z.string().trim().toLowerCase().max(80, 'Unknown category').optional()),
    seller: optionalInUrl(z.string().trim().max(80, 'The seller search can be at most 80 characters').optional()),
    from: dayInUrl('from'),
    to: dayInUrl('to'),
    sort: optionalInUrl(z.enum(['risk', 'deviation', 'recent'], 'sort must be risk, deviation or recent').default('risk')),
    ...paging(20, 100),
  }),
};

const anomalyParams = z.object({ id: idInUrl('Price alert not found', 'PRICE_ANOMALY_NOT_FOUND', 404) });

/** GET /admin/price-anomaly/:id */
export const anomalyRequest = { params: anomalyParams };

/** PATCH /admin/price-anomaly/:id/review */
export const reviewRequest = {
  params: anomalyParams,
  body: z
    .strictObject({
      action: z.enum(PRICE_REVIEW_ACTIONS, 'action must be approve, reject, request_clarification, false_positive or note'),
      reason: z.string('reason must be a text').trim().max(2000, 'reason can be at most 2000 characters').optional(),
    })
    .superRefine((b, ctx) => {
      const length = b.reason?.trim().length ?? 0;
      if ((b.action === 'reject' || b.action === 'request_clarification') && length < 5) {
        ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Give a reason of at least 5 characters: the seller will read it' });
      }
      if (b.action === 'note' && length < 1) ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Write the note' });
    }),
};

/** GET /products/:id/price-history */
export const priceHistoryRequest = {
  params: z.object({ id: idInUrl('Invalid product id', 'INVALID_PRODUCT_ID') }),
  query: z.strictObject({ ...paging(20, 100) }),
};
