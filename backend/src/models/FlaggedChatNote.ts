import mongoose from 'mongoose';
import { appendOnly } from './plugins/appendOnly.ts';
import { encryptedFieldsPlugin } from './plugins/encryptedFields.ts';

// An admin's private note on a flagged chat (docs/FLAGGED_CHATS.md). Never shown to customers, never changed: a
// correction is another note. Encrypted at rest, removed with its flag.

const flaggedChatNoteSchema = new mongoose.Schema(
  {
    flag: { type: mongoose.Schema.Types.ObjectId, ref: 'FlaggedChat', required: true },
    author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    text: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

flaggedChatNoteSchema.index({ flag: 1, createdAt: 1 });
flaggedChatNoteSchema.plugin(appendOnly, { name: 'Flagged chat note' });
flaggedChatNoteSchema.plugin(encryptedFieldsPlugin, { collection: 'flaggedchatnotes' });

export default mongoose.model('FlaggedChatNote', flaggedChatNoteSchema);
