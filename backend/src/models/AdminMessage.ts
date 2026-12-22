import type { MessageCategory, MessageRole, MessageSegment, AdminMessageStatus } from '@shopsphere/shared';
import mongoose from 'mongoose';

// One message from an admin to many accounts (docs/ADMIN_MESSAGES.md): what it says, who it is for, how it goes
// (in the app, by email or both) and how far sending has come. Each recipient's own outcome is a MessageDelivery.
//
// It lives in the collection of the earlier Announcements, so their history stays: an announcement has no `status`
// (it was sent at once) and keeps its own fields (message, sentBy, recipients, emails, link), read by the service.

export const MESSAGE_CATEGORIES = [
  'general',
  'promotional',
  'discount',
  'product_update',
  'order_update',
  'payment',
  'maintenance',
  'security',
  'important',
] as const satisfies readonly MessageCategory[];
const LEGACY_CATEGORIES = ['promotions', 'system'] as const satisfies readonly MessageCategory[];

export const MESSAGE_STATUSES = ['draft', 'scheduled', 'sending', 'sent', 'partially_failed', 'failed', 'cancelled'] as const satisfies readonly AdminMessageStatus[];
/** Sending is over (or the message was sent before statuses existed). */
export const DISPATCHED = ['sent', 'partially_failed', 'failed'] as const satisfies readonly AdminMessageStatus[];
/** May still be changed: nothing has been sent. */
export const EDITABLE = ['draft', 'scheduled', 'cancelled'] as const satisfies readonly AdminMessageStatus[];

export const MESSAGE_ROLES = ['customer', 'seller', 'admin'] as const satisfies readonly MessageRole[];
export const MESSAGE_SEGMENTS = [
  'customers_active',
  'customers_inactive',
  'customers_with_orders',
  'customers_without_orders',
  'customers_recent_buyers',
  'sellers_approved',
] as const satisfies readonly MessageSegment[];
export const AUDIENCE_TYPES = ['all', 'roles', 'segment', 'users'] as const;

export const TITLE_MAX = 120;
export const SUBJECT_MAX = 150;
export const CONTENT_MAX = 5000;
/** Accounts picked one by one. */
export const MAX_PICKED = 500;

const count = { type: Number, default: 0, min: 0 };

const adminMessageSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, maxlength: TITLE_MAX },
    subject: { type: String, maxlength: SUBJECT_MAX },
    content: { type: String, maxlength: CONTENT_MAX },
    category: { type: String, enum: [...MESSAGE_CATEGORIES, ...LEGACY_CATEGORIES], required: true },
    channels: {
      type: new mongoose.Schema({ inApp: { type: Boolean, default: true }, email: { type: Boolean, default: false } }, { _id: false }),
      default: undefined,
    },
    audience: {
      type: new mongoose.Schema(
        {
          type: { type: String, enum: AUDIENCE_TYPES, required: true },
          roles: { type: [String], enum: MESSAGE_ROLES, default: undefined },
          segment: { type: String, enum: MESSAGE_SEGMENTS },
          users: { type: [mongoose.Schema.Types.ObjectId], ref: 'User', default: undefined },
        },
        { _id: false },
      ),
      // An announcement stored a plain string here ('everyone', 'customers', 'sellers').
      default: undefined,
    },
    cta: {
      type: new mongoose.Schema({ label: { type: String, maxlength: 40 }, link: { type: String, maxlength: 300 } }, { _id: false }),
      default: undefined,
    },
    status: { type: String, enum: MESSAGE_STATUSES },
    scheduledAt: { type: Date },
    startedAt: { type: Date },
    sentAt: { type: Date },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    // While one server sends it: after this, the sender is taken to have crashed and another may go on.
    lockedUntil: { type: Date },
    // The last account it was sent to, so a sender that stopped goes on from there instead of starting again.
    cursor: { type: mongoose.Schema.Types.ObjectId },
    stats: {
      recipients: count,
      inApp: { sent: count, skipped: count, failed: count },
      email: { queued: count, sent: count, skipped: count, failed: count },
    },
    // ---- Announcements (before Admin Messages): read only ----
    message: { type: String },
    link: { type: String },
    sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    recipients: { type: Number },
    emails: { type: Number },
  },
  // `audience` was a string in announcements: Mixed reading would be wrong, so legacy documents are read lean.
  { timestamps: true, collection: 'announcements', strict: true },
);

adminMessageSchema.index({ createdAt: -1 });
adminMessageSchema.index({ status: 1, createdAt: -1 });
// The scheduler: due ones, and ones whose sender stopped.
adminMessageSchema.index({ status: 1, scheduledAt: 1 });
adminMessageSchema.index({ status: 1, lockedUntil: 1 });

export default mongoose.model('AdminMessage', adminMessageSchema);
