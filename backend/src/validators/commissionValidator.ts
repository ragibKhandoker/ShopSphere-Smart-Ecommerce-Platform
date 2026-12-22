import type { UpdateCommissionRequest, UpdateSellerCommissionRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { MAX_COMMISSION_RATE } from '../models/CommissionSettings.ts';
import { idInUrl } from './commonValidator.ts';

// Platform commission (docs/SELLER_ANALYTICS.md). Admins only. A rate is a percentage with at most 2 decimals.

const rate = z
  .number(`The rate must be a number from 0 to ${MAX_COMMISSION_RATE}`)
  .min(0, `The rate must be a number from 0 to ${MAX_COMMISSION_RATE}`)
  .max(MAX_COMMISSION_RATE, `The rate must be a number from 0 to ${MAX_COMMISSION_RATE}`)
  .refine((v) => Math.round(v * 100) === v * 100, 'Use at most 2 decimals');

// PUT /api/v1/admin/commission
export const updateCommissionRequest = { body: z.strictObject({ platformRate: rate }) satisfies z.ZodType<UpdateCommissionRequest> };

// PATCH /api/v1/admin/sellers/:id/commission   null: the platform's rate again.
export const updateSellerCommissionRequest = {
  params: z.object({ id: idInUrl('Seller not found', 'NOT_FOUND', 404) }),
  body: z.strictObject({ rate: rate.nullable() }) satisfies z.ZodType<UpdateSellerCommissionRequest>,
};
