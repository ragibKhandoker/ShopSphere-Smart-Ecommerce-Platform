import crypto from 'node:crypto';
import type { AssistantAttachment, AssistantChatMessage, AssistantConversationSummary, AssistantLanguage, AssistantToolName } from '@shopsphere/shared';
import type {
  BetaContentBlock,
  BetaMessage,
  BetaMessageParam,
  BetaTextBlockParam,
  BetaToolResultBlockParam,
  BetaToolUseBlock,
  MessageCreateParamsNonStreaming,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import mongoose from 'mongoose';
import { assistantConfig } from '../../config/assistant.ts';
import AssistantConversation from '../../models/AssistantConversation.ts';
import AssistantMessage from '../../models/AssistantMessage.ts';
import AssistantUsage from '../../models/AssistantUsage.ts';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { linkFlagsToAccount, screenMessage } from '../chatFlags/flagging.ts';
import { assistantModel, isServiceProblem, serviceErrorCode } from './claudeClient.ts';
import { detectLanguage } from './language.ts';
import { contextNote, SYSTEM_PROMPT } from './prompt.ts';
import { ASSISTANT_TOOLS } from './tools/index.ts';
import { runTool, toolDefinitionsFor, type ToolCallRecord, type ToolContext, type ToolReferences } from './tools/registry.ts';

// The shopping assistant's conversations (docs/AI_TOOL_BASED_ANSWERS.md).
//
// One answer is a loop on the Messages API: Claude reads the conversation and either answers or asks for tools; the
// backend runs the tools it asked for (all of one round in parallel, through the registry's checks), sends every
// result back in one message, and asks again, until Claude answers or the round limit is reached.
//
// Within the loop Claude's replies go back exactly as they came (thinking included). Between answers only the text
// is kept, with short notes of what was shown (product ids, order numbers, article slugs) so follow-up questions
// ("compare the first two") still work; earlier turns are re-sent as plain text.

type Id = mongoose.Types.ObjectId;

const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const MAX_ATTACHMENTS = 6;
const TITLE_MAX = 60;

export class AssistantUnavailableError extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super('The assistant is not available right now. Please try again in a few minutes.');
    this.reason = reason;
  }
}

export class ConversationNotFoundError extends Error {
  constructor() {
    super('This conversation was not found. It may have expired.');
  }
}

/** Who is asking: the account from the access token, or the guest's conversation token. */
export interface Asker extends ToolContext {
  guestToken?: string;
}

// ---------- Ownership ----------

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
const sameHash = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

interface ConversationDoc {
  _id: Id;
  user: Id | null;
  guestKey?: string | null;
  title: string;
  language: AssistantLanguage;
  messageCount: number;
  lastMessageAt: Date;
  createdAt?: Date;
}

/**
 * The conversation if it belongs to the asker; null otherwise (someone else's answers like a missing one). A guest
 * who signs in keeps their conversation: it moves to their account.
 */
const ownConversation = async (id: string, who: Asker): Promise<ConversationDoc | null> => {
  if (!mongoose.isValidObjectId(id)) return null;
  const conv = await AssistantConversation.findById(id).select('+guestKey').lean<ConversationDoc>();
  if (!conv) return null;
  if (conv.user) return who.userId && conv.user.equals(who.userId) ? conv : null;
  if (!who.guestToken || !conv.guestKey || !sameHash(conv.guestKey, hashToken(who.guestToken))) return null;
  if (who.userId) {
    const user = new mongoose.Types.ObjectId(who.userId);
    await Promise.all([
      AssistantConversation.updateOne({ _id: conv._id, user: null }, { $set: { user, guestKey: null } }),
      AssistantMessage.updateMany({ conversation: conv._id }, { $set: { user } }),
      linkFlagsToAccount(conv._id, user),
    ]);
    return { ...conv, user, guestKey: null };
  }
  return conv;
};

// ---------- As the API sends them ----------

interface MessageDoc {
  _id: Id;
  role: 'user' | 'assistant';
  content: string;
  language: AssistantLanguage;
  toolCalls?: { name: string; status: string }[];
  attachments?: AssistantAttachment[];
  createdAt: Date;
}

export const messageJson = (m: MessageDoc): BeforeJson<AssistantChatMessage> => ({
  id: String(m._id),
  role: m.role,
  content: m.content,
  language: m.language,
  attachments: m.attachments ?? [],
  toolsUsed: [...new Set((m.toolCalls ?? []).filter((t) => t.status === 'success').map((t) => t.name as AssistantToolName))],
  createdAt: m.createdAt,
});

const summaryJson = (c: ConversationDoc): BeforeJson<AssistantConversationSummary> => ({
  id: String(c._id),
  title: c.title,
  lastMessageAt: c.lastMessageAt,
  messageCount: c.messageCount,
});

// ---------- Reading and deleting ----------

export const listConversations = async (userId: string, { page, limit }: { page: number; limit: number }) => {
  const filter = { user: new mongoose.Types.ObjectId(userId) };
  const [rows, total] = await Promise.all([
    AssistantConversation.find(filter).sort({ lastMessageAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean<ConversationDoc[]>(),
    AssistantConversation.countDocuments(filter),
  ]);
  return { conversations: rows.map(summaryJson), total, page, pages: Math.ceil(total / limit) };
};

/** The newest `limit` messages before `before` (a message id), oldest first. */
export const conversationMessages = async (id: string, who: Asker, { before, limit }: { before?: string; limit: number }) => {
  const conv = await ownConversation(id, who);
  if (!conv) throw new ConversationNotFoundError();
  const filter: Record<string, unknown> = { conversation: conv._id };
  if (before && mongoose.isValidObjectId(before)) {
    const anchor = await AssistantMessage.findOne({ _id: before, conversation: conv._id }).select('createdAt').lean<{ _id: Id; createdAt: Date }>();
    if (anchor) filter.$or = [{ createdAt: { $lt: anchor.createdAt } }, { createdAt: anchor.createdAt, _id: { $lt: anchor._id } }];
  }
  const rows = await AssistantMessage.find(filter).sort({ createdAt: -1, _id: -1 }).limit(limit + 1).lean<MessageDoc[]>();
  return { conversation: summaryJson(conv), messages: rows.slice(0, limit).reverse().map(messageJson), hasMore: rows.length > limit };
};

/** true: deleted. */
export const deleteConversation = async (id: string, who: Asker) => {
  const conv = await ownConversation(id, who);
  if (!conv) return false;
  await Promise.all([AssistantMessage.deleteMany({ conversation: conv._id }), AssistantConversation.deleteOne({ _id: conv._id })]);
  return true;
};

/** Everything of an account, when it is closed (services/accountClosure.ts). */
export const forgetAssistantDataOf = async (userId: string | Id) => {
  const user = new mongoose.Types.ObjectId(String(userId));
  const [messages, conversations] = await Promise.all([AssistantMessage.deleteMany({ user }), AssistantConversation.deleteMany({ user })]);
  return messages.deletedCount + conversations.deletedCount;
};

// ---------- History for the model ----------

/** A short note of what an earlier answer showed, so the model can refer back to it. */
const shownNote = (attachments: AssistantAttachment[] = []) => {
  const products = new Map<string, string>();
  const orders = new Set<string>();
  const articles = new Set<string>();
  for (const a of attachments) {
    if (a.type === 'products' || a.type === 'comparison') for (const p of a.products) products.set(p.id, p.title);
    if (a.type === 'reviews') products.set(a.product.id, a.product.title);
    if (a.type === 'orders') for (const o of a.orders) orders.add(o.orderNumber);
    if (a.type === 'order') orders.add(a.order.orderNumber);
    if (a.type === 'tracking' || a.type === 'eligibility') orders.add(a.orderNumber);
    if (a.type === 'help_articles') for (const h of a.articles) articles.add(h.slug);
  }
  const parts = [
    products.size && `products ${[...products].slice(0, 10).map(([id, title]) => `"${title}" (id ${id})`).join(', ')}`,
    orders.size && `orders ${[...orders].slice(0, 10).join(', ')}`,
    articles.size && `help articles ${[...articles].slice(0, 6).join(', ')}`,
  ].filter(Boolean);
  return parts.length ? `\n\n[Shown to the customer with this answer: ${parts.join('; ')}]` : '';
};

/** Earlier messages as plain text turns, user first, never two of one role in a row. */
const historyOf = (docs: MessageDoc[]): BetaMessageParam[] => {
  const turns: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of docs) {
    const text = m.role === 'assistant' ? m.content + shownNote(m.attachments) : m.content;
    const last = turns.at(-1);
    if (last?.role === m.role) last.content += `\n\n${text}`;
    else turns.push({ role: m.role, content: text });
  }
  while (turns[0]?.role === 'assistant') turns.shift();
  return turns;
};

// ---------- What the answer shows ----------

const attachmentKey = (a: AssistantAttachment) => {
  switch (a.type) {
    case 'products':
    case 'comparison':
      return `${a.type}:${a.products.map((p) => p.id).join(',')}`;
    case 'orders':
      return `orders:${a.orders.map((o) => o.orderNumber).join(',')}`;
    case 'order':
      return `order:${a.order.orderNumber}`;
    case 'tracking':
    case 'eligibility':
      return `${a.type}:${'kind' in a ? a.kind : ''}:${a.orderNumber}`;
    case 'reviews':
      return `reviews:${a.product.id}`;
    case 'help_articles':
      return `help:${a.articles.map((h) => h.slug).join(',')}`;
    case 'policy':
      return `policy:${a.topic}`;
  }
};

/** The cards of the tools that ran, in order, each once; the most recent ones when there are many. */
const attachmentsOf = (calls: ToolCallRecord[]) => {
  const seen = new Map<string, AssistantAttachment>();
  for (const c of calls) if (c.status === 'success' && c.attachment) seen.set(attachmentKey(c.attachment), c.attachment);
  return [...seen.values()].slice(-MAX_ATTACHMENTS);
};

const referencesOf = (calls: ToolCallRecord[]) => {
  const merged: Required<ToolReferences> = { products: [], orders: [], articles: [] };
  for (const c of calls) for (const key of ['products', 'orders', 'articles'] as const) merged[key].push(...(c.references?.[key] ?? []));
  const unique = (list: string[]) => (list.length ? [...new Set(list)].slice(0, 50) : undefined);
  return { products: unique(merged.products), orders: unique(merged.orders), articles: unique(merged.articles) };
};

// ---------- Talking to Claude ----------

const REFUSED: Record<AssistantLanguage, string> = {
  en: 'Sorry, I can’t help with that request. I’m happy to help you find products, check our policies or follow your orders.',
  bn: 'দুঃখিত, এই অনুরোধে আমি সাহায্য করতে পারছি না। পণ্য খোঁজা, আমাদের নীতিমালা জানা বা আপনার অর্ডার দেখতে আমি সাহায্য করতে পারি।',
  banglish: 'Dukkhito, ei request e ami help korte parchi na. Product khuja, amader policy jana ba apnar order dekhte ami help korte pari.',
};

const NO_ANSWER: Record<AssistantLanguage, string> = {
  en: 'Sorry, I couldn’t finish that answer. Could you ask again, maybe a little more specifically?',
  bn: 'দুঃখিত, উত্তরটি শেষ করতে পারিনি। আরেকটু নির্দিষ্ট করে আবার জিজ্ঞেস করবেন?',
  banglish: 'Dukkhito, uttor ta shesh korte parini. Arektu specific kore abar jiggesh korben?',
};

const textOf = (content: BetaContentBlock[]) =>
  content
    .filter((b) => b.type === 'text')
    .map((b) => (b as { text: string }).text)
    .join('')
    .trim();

const usedFallback = (response: BetaMessage) =>
  response.content.some((b) => b.type === 'fallback') || (response.usage.iterations ?? []).some((i) => (i as { type?: string }).type === 'fallback_message');

const tooManyCalls = (name: string): ToolCallRecord => ({
  name,
  status: 'error',
  durationMs: 0,
  cached: false,
  result: { success: false, error: { code: 'TOO_MANY_CALLS', message: 'Too many tool calls at once. Use the results you have, or ask for fewer at a time.' } },
});

interface TurnResult {
  text: string;
  outcome: 'answered' | 'refused' | 'failed';
  /** Why the model declined, when it said so. */
  refusalCategory?: string | null;
  calls: ToolCallRecord[];
  rounds: number;
  inputTokens: number;
  outputTokens: number;
  fallback: boolean;
}

/** The tool loop for one answer. Throws AssistantUnavailableError when Claude can't be reached. */
const runTurn = async (messages: BetaMessageParam[], who: ToolContext, language: AssistantLanguage): Promise<TurnResult> => {
  const cfg = assistantConfig();
  const tools = toolDefinitionsFor(ASSISTANT_TOOLS);
  const system: BetaTextBlockParam[] = [
    // Stable: cached together with the tool list in front of it.
    { type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } },
    { type: 'text', text: contextNote({ signedIn: Boolean(who.userId), language }) },
  ];
  const deadline = Date.now() + cfg.turnTimeoutMs;
  const result: TurnResult = { text: '', outcome: 'answered', calls: [], rounds: 0, inputTokens: 0, outputTokens: 0, fallback: false };
  const model = assistantModel();

  for (let request = 0; request <= cfg.maxToolRounds + 2; request++) {
    const lastRound = result.rounds >= cfg.maxToolRounds;
    const remaining = deadline - Date.now();
    if (remaining <= 1000) throw new AssistantUnavailableError('AI_TIMEOUT');
    const params: MessageCreateParamsNonStreaming = {
      model: cfg.model,
      max_tokens: cfg.maxTokens,
      system,
      tools,
      messages,
      output_config: { effort: cfg.effort },
      // Out of rounds: answer with what the tools gave so far.
      ...(lastRound && { tool_choice: { type: 'none' } }),
      // When the model declines, a fallback model answers in the same call (docs/AI_TOOL_BASED_ANSWERS.md).
      ...(cfg.fallbacks && { betas: [FALLBACK_BETA], fallbacks: 'default' }),
    };
    let response: BetaMessage;
    try {
      response = await model.create(params, { timeout: Math.min(cfg.modelTimeoutMs, remaining) });
    } catch (err) {
      if (isServiceProblem(err)) throw new AssistantUnavailableError(serviceErrorCode(err));
      throw err;
    }
    result.inputTokens += (response.usage.input_tokens ?? 0) + (response.usage.cache_read_input_tokens ?? 0) + (response.usage.cache_creation_input_tokens ?? 0);
    result.outputTokens += response.usage.output_tokens ?? 0;
    if (usedFallback(response)) result.fallback = true;

    if (response.stop_reason === 'refusal') {
      result.outcome = 'refused';
      result.refusalCategory = response.stop_details?.category ?? null;
      result.text = REFUSED[language];
      return result;
    }
    if (response.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: response.content });
      continue;
    }

    const toolUses = response.content.filter((b): b is BetaToolUseBlock => b.type === 'tool_use');
    if (response.stop_reason === 'tool_use' && toolUses.length && !lastRound) {
      result.rounds++;
      // Exactly as it came: the next request continues from it.
      messages.push({ role: 'assistant', content: response.content });
      const calls = await Promise.all(toolUses.map((b, i) => (i < cfg.maxToolsPerRound ? runTool(ASSISTANT_TOOLS, b.name, b.input, who) : Promise.resolve(tooManyCalls(b.name)))));
      result.calls.push(...calls);
      // Every result of the round in one message, failures marked as errors.
      const results: BetaToolResultBlockParam[] = toolUses.map((b, i) => ({
        type: 'tool_result',
        tool_use_id: b.id,
        content: JSON.stringify(calls[i].result),
        ...(!calls[i].result.success && { is_error: true }),
      }));
      messages.push({ role: 'user', content: results });
      continue;
    }

    result.text = textOf(response.content);
    if (!result.text) {
      result.outcome = 'failed';
      result.text = NO_ANSWER[language];
    }
    return result;
  }
  result.outcome = 'failed';
  result.text = NO_ANSWER[language];
  return result;
};

// ---------- Usage records ----------

const recordUsage = async (turn: Omit<TurnResult, 'text'> | null, extra: { durationMs: number; language: AssistantLanguage; signedIn: boolean; errorCode?: string }) => {
  const { analyticsRetentionDays } = assistantConfig();
  const expiresAt = new Date(Date.now() + analyticsRetentionDays * 86_400_000);
  const at = new Date();
  const rows: Record<string, unknown>[] = [
    {
      kind: 'turn',
      at,
      outcome: turn?.outcome ?? 'failed',
      errorCode: extra.errorCode,
      durationMs: extra.durationMs,
      toolCalls: turn?.calls.length ?? 0,
      rounds: turn?.rounds ?? 0,
      inputTokens: turn?.inputTokens ?? 0,
      outputTokens: turn?.outputTokens ?? 0,
      fallback: turn?.fallback ?? false,
      language: extra.language,
      signedIn: extra.signedIn,
      expiresAt,
    },
    ...(turn?.calls ?? []).map((c) => ({
      kind: 'tool',
      at,
      outcome: c.status,
      tool: c.name,
      errorCode: c.result.success ? undefined : c.result.error.code,
      durationMs: c.durationMs,
      expiresAt,
    })),
  ];
  try {
    await AssistantUsage.insertMany(rows);
  } catch (err) {
    // Statistics never cost the customer their answer.
    console.error('Assistant usage not recorded:', (err as Error).message);
  }
};

// ---------- Sending a message ----------

export interface SendMessageInput {
  message: string;
  conversationId?: string;
}

/** Answers a customer's message, in their conversation or a new one. */
export const sendMessage = async (who: Asker, { message, conversationId }: SendMessageInput) => {
  const cfg = assistantConfig();
  if (!cfg.enabled) throw new AssistantUnavailableError('DISABLED');
  const started = Date.now();
  const language = detectLanguage(message);

  let conv = conversationId ? await ownConversation(conversationId, who) : null;
  if (conversationId && !conv) throw new ConversationNotFoundError();

  const earlier = conv
    ? (await AssistantMessage.find({ conversation: conv._id }).sort({ createdAt: -1, _id: -1 }).limit(cfg.historyMessages).lean<MessageDoc[]>()).reverse()
    : [];
  const messages = historyOf(earlier);
  const last = messages.at(-1);
  // An earlier question that got no answer (the service was down): asked again together with this one.
  if (last?.role === 'user' && typeof last.content === 'string') last.content += `\n\n${message}`;
  else messages.push({ role: 'user', content: message });

  let turn: TurnResult;
  try {
    turn = await runTurn(messages, who, language);
  } catch (err) {
    const errorCode = err instanceof AssistantUnavailableError ? err.reason : 'INTERNAL_ERROR';
    await recordUsage(null, { durationMs: Date.now() - started, language, signedIn: Boolean(who.userId), errorCode });
    throw err;
  }

  // Saved only once there is an answer.
  const now = new Date();
  const expiresAt = new Date(now.getTime() + cfg.retentionDays * 86_400_000);
  let guestToken: string | undefined;
  if (!conv) {
    if (!who.userId) guestToken = crypto.randomBytes(24).toString('base64url');
    const created = await AssistantConversation.create({
      user: who.userId ?? null,
      guestKey: guestToken ? hashToken(guestToken) : null,
      title: message.replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX) || 'New conversation',
      language,
      expiresAt,
    });
    conv = { _id: created._id, user: created.user ?? null, title: created.title, language, messageCount: 0, lastMessageAt: now };
  }

  const user = who.userId ? new mongoose.Types.ObjectId(who.userId) : null;
  const userDoc = await AssistantMessage.create({ conversation: conv._id, user, role: 'user', content: message, language, expiresAt });
  const answerDoc = await AssistantMessage.create({
    conversation: conv._id,
    user,
    role: 'assistant',
    content: turn.text,
    language,
    toolCalls: turn.calls.map((c) => ({ name: c.name, status: c.status, durationMs: c.durationMs, ...(!c.result.success && { errorCode: c.result.error.code }) })),
    references: referencesOf(turn.calls),
    attachments: attachmentsOf(turn.calls),
    expiresAt,
  });
  // The whole conversation is kept retentionDays after its latest message.
  await Promise.all([
    AssistantConversation.updateOne({ _id: conv._id }, { $set: { lastMessageAt: now, expiresAt, language }, $inc: { messageCount: 2 } }),
    AssistantMessage.updateMany({ conversation: conv._id, _id: { $nin: [userDoc._id, answerDoc._id] } }, { $set: { expiresAt } }),
  ]);
  await recordUsage(turn, { durationMs: Date.now() - started, language, signedIn: Boolean(who.userId) });
  // Whether an admin should look at this (docs/FLAGGED_CHATS.md). Never throws, and changes nothing about the answer.
  await screenMessage({
    conversation: { _id: conv._id, startedAt: conv.createdAt ?? now },
    userId: who.userId ?? null,
    question: { _id: userDoc._id, text: message, at: userDoc.createdAt },
    answer: { _id: answerDoc._id, text: turn.text, at: answerDoc.createdAt },
    toolCalls: turn.calls.map((c) => ({ name: c.name, status: c.status, errorCode: c.result.success ? null : c.result.error.code })),
    refused: turn.outcome === 'refused',
    refusalCategory: turn.refusalCategory ?? null,
    systemPrompt: SYSTEM_PROMPT,
  });

  return {
    conversationId: String(conv._id),
    ...(guestToken && { guestToken }),
    userMessage: messageJson(userDoc.toObject() as unknown as MessageDoc),
    message: messageJson(answerDoc.toObject() as unknown as MessageDoc),
  };
};
