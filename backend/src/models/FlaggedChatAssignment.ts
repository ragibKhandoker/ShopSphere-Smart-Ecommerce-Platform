import mongoose from 'mongoose';
import { appendOnly } from './plugins/appendOnly.ts';

// Who a flagged chat was given to, by whom and why (docs/FLAGGED_CHATS.md). Written once, removed with its flag.

const flaggedChatAssignmentSchema = new mongoose.Schema(
  {
    flag: { type: mongoose.Schema.Types.ObjectId, ref: 'FlaggedChat', required: true },
    assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    /** null: taken off everybody. */
    assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reason: { type: String, default: '', maxlength: 500 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

flaggedChatAssignmentSchema.index({ flag: 1, createdAt: 1 });
flaggedChatAssignmentSchema.plugin(appendOnly, { name: 'Flagged chat assignment' });

export default mongoose.model('FlaggedChatAssignment', flaggedChatAssignmentSchema);
