import type { DeliveryChannel, DeliveryStatus } from '@shopsphere/shared';
import mongoose from 'mongoose';
import AdminMessage, { DISPATCHED } from '../models/AdminMessage.ts';
import MessageDelivery, { type DeliveryReason } from '../models/MessageDelivery.ts';

// Moving one admin-message delivery on, and the message's own status with it (docs/ADMIN_MESSAGES.md). Only models
// in here: the email hooks (services/emailHooks.ts) use it from the API server and from the email worker alike.

type Id = mongoose.Types.ObjectId | string;

/** Where each delivery status is counted on the message, per channel. pending isn't counted. */
const COUNTER: Record<DeliveryChannel, Partial<Record<DeliveryStatus, string>>> = {
  inApp: { sent: 'stats.inApp.sent', skipped: 'stats.inApp.skipped', failed: 'stats.inApp.failed' },
  email: { queued: 'stats.email.queued', sent: 'stats.email.sent', skipped: 'stats.email.skipped', failed: 'stats.email.failed' },
};

/** The counters to change when `n` deliveries of a channel go from one status to another. */
export const shift = (channel: DeliveryChannel, from: DeliveryStatus | null, to: DeliveryStatus, n = 1) => {
  const inc: Record<string, number> = {};
  const a = from && COUNTER[channel][from];
  const b = COUNTER[channel][to];
  if (a) inc[a] = (inc[a] ?? 0) - n;
  if (b) inc[b] = (inc[b] ?? 0) + n;
  return inc;
};

/**
 * Once sending is over, the status follows the counts: nothing failed → sent; something failed and something got
 * through (emails still in the queue count as getting through) → partially_failed; everything tried failed → failed.
 * One atomic update; a message that is still being sent or was never sent is left alone.
 */
export const settleStatus = (id: Id) =>
  AdminMessage.updateOne(
    { _id: id, status: { $in: DISPATCHED } },
    [
      {
        $set: {
          status: {
            $let: {
              vars: {
                failed: { $add: ['$stats.inApp.failed', '$stats.email.failed'] },
                through: { $add: ['$stats.inApp.sent', '$stats.email.sent', '$stats.email.queued'] },
              },
              in: { $cond: [{ $eq: ['$$failed', 0] }, 'sent', { $cond: [{ $eq: ['$$through', 0] }, 'failed', 'partially_failed'] }] },
            },
          },
        },
      },
    ],
    { timestamps: false, updatePipeline: true },
  );

/**
 * Moves one delivery on, only from the statuses given, in one atomic step: told twice (a hook after a crash), it
 * moves once and the counts stay right. Returns whether it moved.
 */
export const moveDelivery = async (
  message: Id,
  user: Id,
  channel: DeliveryChannel,
  from: DeliveryStatus[],
  to: DeliveryStatus,
  extra: { reason?: DeliveryReason; error?: string; sentAt?: Date } = {},
) => {
  const before = await MessageDelivery.findOneAndUpdate(
    { message, user, channel, status: { $in: from } },
    { $set: { status: to, ...extra }, ...(extra.reason ? {} : { $unset: { reason: 1, error: 1 } }) },
    { projection: { status: 1 } },
  ).lean();
  if (!before) return false;
  await AdminMessage.updateOne({ _id: message }, { $inc: shift(channel, before.status as DeliveryStatus, to) }, { timestamps: false });
  await settleStatus(message);
  return true;
};
