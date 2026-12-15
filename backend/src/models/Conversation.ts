import mongoose from 'mongoose';

// A chat between one customer and one seller (services/chat.ts, docs/CHAT.md).
//
// There is one per customer and seller, whatever product it started from: the unique index on
// { customer, seller } makes sure of it, also when both tabs of a customer open it at the same moment.
// `product` is what it was last about. The list shows `lastMessage*` without reading the messages.

export const CONVERSATION_STATUSES = ['active', 'closed'] as const;

const conversationSchema = new mongoose.Schema(
  {
    // Both, so "my conversations" is one query whichever side the account is on.
    participants: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], required: true, immutable: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    lastMessage: { type: mongoose.Schema.Types.ObjectId, ref: 'Message' },
    lastMessageAt: { type: Date },
    lastMessagePreview: { type: String, maxlength: 140, default: '' },
    lastSender: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    // Messages each side hasn't read.
    unreadCounts: {
      customer: { type: Number, default: 0, min: 0 },
      seller: { type: Number, default: 0, min: 0 },
    },
    status: { type: String, enum: CONVERSATION_STATUSES, default: 'active' },
    closedAt: { type: Date, default: null },
    closedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

conversationSchema.index({ customer: 1, seller: 1 }, { unique: true });
// Each side's list, most recent first, and its unread ones.
conversationSchema.index({ customer: 1, lastMessageAt: -1 });
conversationSchema.index({ seller: 1, lastMessageAt: -1 });
conversationSchema.index({ participants: 1 });

export default mongoose.model('Conversation', conversationSchema);
