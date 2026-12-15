import mongoose from 'mongoose';

// One message of a conversation (services/chat.ts, docs/CHAT.md). Saved before anyone is told about it.
//
//   sent (saved) -> delivered (an app of the receiver acknowledged it) -> read (the receiver opened it)
//
// `clientId` is the id the sending app gave it: sending again after a lost answer finds the one already saved.

export const MESSAGE_TYPES = ['text', 'image', 'system'] as const;
export const MESSAGE_STATUSES = ['sent', 'delivered', 'read'] as const;
export const MAX_MESSAGE_LENGTH = 2000;

const attachmentSchema = new mongoose.Schema(
  {
    url: { type: String, required: true, maxlength: 500 },
    name: { type: String, default: '', maxlength: 200 },
    type: { type: String, default: '', maxlength: 100 },
  },
  { _id: false },
);

const messageSchema = new mongoose.Schema(
  {
    conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'Conversation', required: true, immutable: true },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    receiver: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    content: { type: String, required: true, maxlength: MAX_MESSAGE_LENGTH, immutable: true },
    type: { type: String, enum: MESSAGE_TYPES, default: 'text', immutable: true },
    // Photos, for later. Text comes first.
    attachments: { type: [attachmentSchema], default: undefined },
    // The product the customer asked about with it. Always the seller's (checked on sending).
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    status: { type: String, enum: MESSAGE_STATUSES, default: 'sent' },
    deliveredAt: { type: Date, default: null },
    readAt: { type: Date, default: null },
    clientId: { type: String, maxlength: 64 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// A conversation's messages, newest first, page by page (the _id grows with time).
messageSchema.index({ conversation: 1, _id: -1 });
// What one account hasn't had or read yet.
messageSchema.index({ receiver: 1, status: 1 });
// The same message sent twice by one app is saved once.
messageSchema.index({ sender: 1, clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } });

export default mongoose.model('Message', messageSchema);
