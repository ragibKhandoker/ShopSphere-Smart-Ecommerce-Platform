import mongoose from 'mongoose';
import { ASSISTANT_LANGUAGES } from './AssistantConversation.ts';

// One message of a conversation with the shopping assistant (docs/AI_TOOL_BASED_ANSWERS.md).
//
// Stored: the text, the language, which tools answered it (name, status, how long, an error code), compact
// references to what the answer was about (product ids, order numbers, article slugs), and the cards the chat shows
// under the answer. Never stored: tool arguments, the model's reasoning, or private details such as addresses and
// phone numbers (the tools never return those in the first place). Deleted with its conversation (TTL).

export const TOOL_CALL_STATUSES = ['success', 'error', 'denied'] as const;

const toolCallSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    status: { type: String, enum: TOOL_CALL_STATUSES, required: true },
    durationMs: { type: Number, default: 0 },
    errorCode: { type: String },
  },
  { _id: false },
);

const assistantMessageSchema = new mongoose.Schema(
  {
    conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'AssistantConversation', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    language: { type: String, enum: ASSISTANT_LANGUAGES, default: 'en' },
    toolCalls: { type: [toolCallSchema], default: [] },
    references: {
      products: { type: [String], default: undefined },
      orders: { type: [String], default: undefined },
      articles: { type: [String], default: undefined },
    },
    // What the chat shows under the answer (AssistantAttachment in @shopsphere/shared).
    attachments: { type: [mongoose.Schema.Types.Mixed], default: [] },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// A conversation's messages in order, and its latest page.
assistantMessageSchema.index({ conversation: 1, createdAt: -1, _id: -1 });
assistantMessageSchema.index({ user: 1 }, { partialFilterExpression: { user: { $type: 'objectId' } } });
assistantMessageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('AssistantMessage', assistantMessageSchema);
