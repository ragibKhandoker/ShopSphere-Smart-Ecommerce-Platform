import type { ContactAttemptResult, ContactChannel } from '@shopsphere/shared';
import mongoose from 'mongoose';

// Staff trying to reach a customer about a COD order (docs/COD_RISK.md). Only ever added to. The phone number isn't
// copied here: it stays (encrypted) on the order.

export const CONTACT_RESULTS = [
  'ANSWERED',
  'NO_ANSWER',
  'SWITCHED_OFF',
  'UNREACHABLE',
  'INVALID_NUMBER',
  'WRONG_NUMBER',
  'CUSTOMER_REQUESTED_CALLBACK',
] as const satisfies readonly ContactAttemptResult[];
export const CONTACT_CHANNELS = ['call', 'sms', 'whatsapp'] as const satisfies readonly ContactChannel[];
/** Couldn't get through at all. */
export const UNREACHABLE_RESULTS: readonly ContactAttemptResult[] = ['NO_ANSWER', 'SWITCHED_OFF', 'UNREACHABLE'];
/** The number itself is wrong. */
export const BAD_NUMBER_RESULTS: readonly ContactAttemptResult[] = ['INVALID_NUMBER', 'WRONG_NUMBER'];
/** Got through to the customer. */
export const REACHED_RESULTS: readonly ContactAttemptResult[] = ['ANSWERED', 'CUSTOMER_REQUESTED_CALLBACK'];

const codContactAttemptSchema = new mongoose.Schema(
  {
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, immutable: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    result: { type: String, enum: CONTACT_RESULTS, required: true, immutable: true },
    channel: { type: String, enum: CONTACT_CHANNELS, default: 'call', immutable: true },
    note: { type: String, default: '', maxlength: 500, immutable: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    at: { type: Date, required: true, default: Date.now, immutable: true },
  },
  { timestamps: true },
);

codContactAttemptSchema.index({ customer: 1, at: -1 });
codContactAttemptSchema.index({ order: 1, at: -1 });

export default mongoose.model('CODContactAttempt', codContactAttemptSchema);
