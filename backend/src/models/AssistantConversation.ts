import mongoose from 'mongoose';

// A conversation with the shopping assistant (docs/AI_TOOL_BASED_ANSWERS.md). A signed-in customer's belongs to
// their account; a guest's to the random token it was started with, of which only a hash is stored. MongoDB
// deletes it ASSISTANT_RETENTION_DAYS after the last message (TTL on expiresAt), its messages with it.

export const ASSISTANT_LANGUAGES = ['en', 'bn', 'banglish'] as const;

const assistantConversationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // sha256 of the guest's token, hex. Never the token itself.
    guestKey: { type: String, default: null, select: false },
    title: { type: String, default: 'New conversation', maxlength: 80 },
    language: { type: String, enum: ASSISTANT_LANGUAGES, default: 'en' },
    messageCount: { type: Number, default: 0 },
    lastMessageAt: { type: Date, default: Date.now },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

// "My conversations", newest first.
assistantConversationSchema.index({ user: 1, lastMessageAt: -1 }, { partialFilterExpression: { user: { $type: 'objectId' } } });
assistantConversationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('AssistantConversation', assistantConversationSchema);
