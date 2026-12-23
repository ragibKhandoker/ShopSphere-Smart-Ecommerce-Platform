import * as z from 'zod';
import { CONTACT_CHANNELS, CONTACT_RESULTS } from '../models/CODContactAttempt.ts';
import { COD_REVIEW_ACTIONS, COD_RISK_LEVELS, COD_RISK_STATUSES } from '../models/CODRiskAssessment.ts';
import { dayInUrl, idInUrl, objectId, oneLine, optionalInUrl, paging, searchText, withoutTags } from './commonValidator.ts';

// Fake COD order risk detection (docs/COD_RISK.md). Strict: unknown fields are refused, so a client can never send a
// score, a level, a status or a verification result: every assessment is made on the server.

const clean = (v: string) => oneLine(withoutTags(v));
const note = (max: number) => z.string('The note must be a text').overwrite(clean).max(max, `The note can be at most ${max} characters`);

/** POST /cod-risk/analyze. Customers: addressId (+ total); admins: orderId. Which one is checked in the controller. */
export const analyzeCodRiskRequest = {
  body: z
    .strictObject({
      addressId: objectId('Please choose one of your saved addresses').optional(),
      total: z.number('total must be a number').finite().min(0).max(1e9).optional(),
      orderId: objectId('Order not found').optional(),
    })
    .refine((b) => Boolean(b.addressId) !== Boolean(b.orderId), { error: 'Send either addressId (checkout) or orderId (admin re-analysis)', path: ['addressId'] }),
};

const orderParams = z.object({ orderId: idInUrl('Order not found', 'NOT_FOUND', 404) });

/** GET /orders/:orderId/verification-status, POST …/send-code, …/confirm */
export const codVerificationRequest = { params: orderParams };

/** POST /orders/:orderId/verification/verify */
export const verifyCodPhoneRequest = {
  params: orderParams,
  body: z.strictObject({
    code: z
      .string('Enter the 6-digit code')
      .transform((v) => v.replace(/\s/g, ''))
      .pipe(z.string().regex(/^\d{6}$/, 'Enter the 6-digit code')),
  }),
};

/** GET /admin/cod-risk */
export const listCodRiskRequest = {
  query: z.strictObject({
    level: optionalInUrl(z.enum(COD_RISK_LEVELS, 'Unknown risk level').optional()),
    status: optionalInUrl(z.enum(['open', ...COD_RISK_STATUSES], 'Unknown status').optional()),
    search: searchText,
    minScore: optionalInUrl(z.coerce.number('minScore must be a number').int().min(0).max(100).optional()),
    from: dayInUrl('from'),
    to: dayInUrl('to'),
    sort: optionalInUrl(z.enum(['newest', 'oldest', 'score_desc', 'score_asc'], 'sort must be newest, oldest, score_desc or score_asc').default('newest')),
    ...paging(20, 100),
  }),
};

const assessmentParams = z.object({ id: idInUrl('COD risk assessment not found', 'COD_RISK_NOT_FOUND', 404) });

/** GET /admin/cod-risk/:id */
export const codRiskRequest = { params: assessmentParams };

/** PATCH /admin/cod-risk/:id/review */
export const reviewCodRiskRequest = {
  params: assessmentParams,
  body: z
    .strictObject({
      action: z.enum(COD_REVIEW_ACTIONS, `action must be one of: ${COD_REVIEW_ACTIONS.join(', ')}`),
      note: note(1000).optional(),
      overrideLevel: z.enum(COD_RISK_LEVELS, 'overrideLevel must be LOW, MEDIUM, HIGH or CRITICAL').optional(),
    })
    .superRefine((b, ctx) => {
      const length = b.note?.trim().length ?? 0;
      if (['reject', 'false_positive', 'override'].includes(b.action) && length < 5) {
        ctx.addIssue({ code: 'custom', path: ['note'], message: 'Give a reason of at least 5 characters' });
      }
      if (b.action === 'note' && length < 1) ctx.addIssue({ code: 'custom', path: ['note'], message: 'Write the note' });
      if (b.action === 'override' && !b.overrideLevel) ctx.addIssue({ code: 'custom', path: ['overrideLevel'], message: 'Choose the risk level to set' });
      if (b.action !== 'override' && b.overrideLevel) ctx.addIssue({ code: 'custom', path: ['overrideLevel'], message: 'A level can only be set with the override action' });
    }),
};

/** POST /admin/cod-risk/contact-attempt */
export const logContactAttemptRequest = {
  body: z.strictObject({
    orderId: objectId('Order not found'),
    result: z.enum(CONTACT_RESULTS, `result must be one of: ${CONTACT_RESULTS.join(', ')}`),
    channel: z.enum(CONTACT_CHANNELS, 'channel must be call, sms or whatsapp').default('call'),
    note: note(500).optional(),
  }),
};

/** GET /admin/cod-risk/customers/:customerId, POST …/reconcile */
export const customerCodRiskRequest = {
  params: z.object({ customerId: idInUrl('Customer not found', 'NOT_FOUND', 404) }),
};
