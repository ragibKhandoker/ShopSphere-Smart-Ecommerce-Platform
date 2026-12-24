import mongoose from 'mongoose';

// A message from the contact form (docs/LEGAL_PAGES.md). Only admins read them. No IP address or browser is kept.

export const INQUIRY_CATEGORIES = ['general', 'order_support', 'payment_issue', 'return_refund', 'seller_support', 'technical_issue', 'other'] as const;
export const INQUIRY_CATEGORY_LABELS: Record<(typeof INQUIRY_CATEGORIES)[number], string> = {
  general: 'General inquiry',
  order_support: 'Order support',
  payment_issue: 'Payment issue',
  return_refund: 'Return and refund',
  seller_support: 'Seller support',
  technical_issue: 'Technical issue',
  other: 'Other',
};
export const INQUIRY_STATUSES = ['new', 'in_progress', 'waiting_for_response', 'resolved', 'closed'] as const;
export const INQUIRY_MESSAGE_MAX = 4000;
export const INQUIRY_NOTE_MAX = 2000;
export const INQUIRY_NOTES_MAX = 200;

const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

const contactInquirySchema = new mongoose.Schema(
  {
    // Shown to the sender: "CT-261224-7QK4M".
    reference: { type: String, required: true, unique: true },
    name: { type: String, required: true, maxlength: 60 },
    email: { type: String, required: true, lowercase: true, maxlength: 254, index: true },
    subject: { type: String, required: true, maxlength: 150 },
    category: { type: String, enum: INQUIRY_CATEGORIES, required: true },
    message: { type: String, required: true, maxlength: INQUIRY_MESSAGE_MAX },
    status: { type: String, enum: INQUIRY_STATUSES, default: 'new' },
    // When it was sent while signed in.
    user: { ...user, index: true },
    // The same message sent twice within minutes is one inquiry: a hash of who and what, and one with the time slot.
    contentHash: { type: String, required: true, select: false },
    requestKey: { type: String, required: true, unique: true, select: false },
    resolvedAt: { type: Date, default: null },
    // Between admins. Never sent to the customer.
    notes: { type: [{ text: { type: String, required: true, maxlength: INQUIRY_NOTE_MAX }, author: user, at: { type: Date, required: true } }], default: [] },
    history: { type: [new mongoose.Schema({ status: { type: String, enum: INQUIRY_STATUSES, required: true }, by: user, at: { type: Date, required: true } }, { _id: false })], default: [] },
  },
  { timestamps: true },
);

contactInquirySchema.index({ status: 1, createdAt: -1 });
contactInquirySchema.index({ category: 1, createdAt: -1 });
contactInquirySchema.index({ contentHash: 1, createdAt: -1 });

export default mongoose.model('ContactInquiry', contactInquirySchema);
