import type { DeliveryChannel, DeliveryStatus } from '@shopsphere/shared';
import mongoose from 'mongoose';

// One recipient's copy of an admin message on one channel (docs/ADMIN_MESSAGES.md): whether it was sent, skipped
// (switched off in the settings, no confirmed email) or failed, and why. The text itself stays on the AdminMessage.
//
// Unique per message, account and channel: sending again (after a crash, or a retry) never makes a second copy.
// An email's own tries are those of its EmailJob (key `adminmsg:<message>:<user>`); the email hooks write the outcome
// back here (services/emailHooks.ts).

export const DELIVERY_CHANNELS = ['inApp', 'email'] as const satisfies readonly DeliveryChannel[];
export const DELIVERY_STATUSES = ['pending', 'queued', 'sent', 'skipped', 'failed'] as const satisfies readonly DeliveryStatus[];

/** Why a delivery was skipped or failed. Stored as a code; the page says it in words. */
export const DELIVERY_REASONS = ['opted_out', 'no_verified_email', 'account_closed', 'not_saved', 'not_queued', 'email_failed'] as const;
export type DeliveryReason = (typeof DELIVERY_REASONS)[number];

const messageDeliverySchema = new mongoose.Schema(
  {
    message: { type: mongoose.Schema.Types.ObjectId, ref: 'AdminMessage', required: true, immutable: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    channel: { type: String, enum: DELIVERY_CHANNELS, required: true, immutable: true },
    status: { type: String, enum: DELIVERY_STATUSES, default: 'pending' },
    reason: { type: String, enum: DELIVERY_REASONS },
    // The mail server's last answer (addresses masked), for a failed email. Never a credential.
    error: { type: String, maxlength: 300 },
    attempts: { type: Number, default: 0, min: 0 },
    lastAttemptAt: { type: Date },
    // In-app: saved; email: accepted by the mail server (not proof that it reached the inbox).
    sentAt: { type: Date },
    // Set by the retry that took this delivery from failed back to pending, so it is worked on by that retry only.
    retry: { type: String },
  },
  { timestamps: true, versionKey: false },
);

messageDeliverySchema.index({ message: 1, user: 1, channel: 1 }, { unique: true });
// The details page: one message's deliveries by channel and status; counting them.
messageDeliverySchema.index({ message: 1, channel: 1, status: 1, _id: 1 });
// Whether an account may open a message (GET /api/v1/messages/:id).
messageDeliverySchema.index({ user: 1, message: 1 });

export default mongoose.model('MessageDelivery', messageDeliverySchema);
