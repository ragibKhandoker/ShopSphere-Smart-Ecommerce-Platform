import type {
  ChatAccessPurpose,
  ChatFlagCategory,
  ChatFlagDetails,
  ChatFlagMessage,
  ChatFlagPermissions,
  ChatFlagSeverity,
  ChatFlagSort,
  ChatFlagSource,
  ChatFlagStatus,
  ChatFlagSummary,
  ChatFlagTeam,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import { assistantConfig } from '../../config/assistant.ts';
import AssistantConversation from '../../models/AssistantConversation.ts';
import AssistantMessage from '../../models/AssistantMessage.ts';
import FlaggedChat from '../../models/FlaggedChat.ts';
import FlaggedChatAssignment from '../../models/FlaggedChatAssignment.ts';
import FlaggedChatNote from '../../models/FlaggedChatNote.ts';
import User from '../../models/User.js';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { betweenDays } from '../../utils/days.ts';
import { EMAIL_RE, OBJECT_ID_RE } from '../../validators/commonValidator.ts';
import { canSee, ChatFlagProblem, conflict, flagNotFound, forbidden, permissionsFor, scopeOf, type Viewer } from './access.ts';
import { recordAccess, recordRefusal, type AccessEvent } from './accessLog.ts';
import { maskedEmail, maskText } from './sensitive.ts';

// Reading flagged chats (docs/FLAGGED_CHATS.md): the list, one flag, its conversation. What an admin gets depends on their
// level (access.ts), and every look at a flag or a conversation is in the access log before it is answered.
// Nothing here writes to a conversation.

type Id = mongoose.Types.ObjectId;

interface Person {
  _id: Id;
  name?: string;
  email?: string;
}

export interface FlagDoc {
  _id: Id;
  reference: string;
  conversation: Id;
  conversationStartedAt: Date | null;
  user: Id | null;
  category: ChatFlagCategory;
  severity: ChatFlagSeverity;
  score: number;
  ruleId: string;
  source: ChatFlagSource;
  reason: string;
  teams: ChatFlagTeam[];
  detections: { key: string; message: Id; ruleId: string; source: ChatFlagSource; reason: string; detail: string; severity: ChatFlagSeverity; score: number; at: Date }[];
  messageIds: Id[];
  evidence: { message: Id; role: 'user' | 'assistant'; text: string; at: Date }[];
  status: ChatFlagStatus;
  open: boolean;
  assignedTo: Id | null;
  contentFor: Id | null;
  reviewStartedAt: Date | null;
  reviewStartedBy: Id | null;
  escalations: { team: ChatFlagTeam; reason: string; by: Id | null; at: Date }[];
  closedAt: Date | null;
  closedBy: Id | null;
  closingNote: string;
  dueAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const LIST_FIELDS = 'reference conversation user category severity ruleId source reason teams messageIds status open assignedTo contentFor dueAt createdAt updatedAt';

const peopleOf = async (ids: unknown[]) => {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  const found = unique.length ? await User.find({ _id: { $in: unique } }).select('name email').lean<Person[]>() : [];
  return new Map(found.map((p) => [String(p._id), p]));
};
type People = Awaited<ReturnType<typeof peopleOf>>;
/** An admin account that is gone keeps its place in the history. */
const personJson = (id: unknown, people: People) => (id ? { id: String(id), name: people.get(String(id))?.name ?? 'Deleted account' } : null);

const summaryJson = (f: FlagDoc, viewer: Viewer, people: People): BeforeJson<ChatFlagSummary> => {
  const can = permissionsFor(viewer, f);
  const customer = f.user ? people.get(String(f.user)) : undefined;
  return {
    id: String(f._id),
    reference: f.reference,
    conversationId: String(f.conversation),
    customer: customer ? { id: String(customer._id), name: customer.name ?? '', email: can.read ? (customer.email ?? '') : maskedEmail(customer.email ?? '') } : null,
    category: f.category,
    severity: f.severity,
    source: f.source,
    ruleId: f.ruleId,
    reason: f.reason,
    flaggedMessages: f.messageIds.length,
    status: f.status,
    assignedTo: personJson(f.assignedTo, people),
    teams: f.teams,
    dueAt: f.dueAt,
    overdue: Boolean(f.open && f.dueAt && f.dueAt.getTime() < Date.now()),
    createdAt: f.createdAt,
    updatedAt: f.updatedAt,
    can,
  };
};

// ---------- The list ----------

export interface FlagFilters {
  search: string;
  status: ChatFlagStatus | 'open' | 'overdue' | 'all';
  severity: ChatFlagSeverity | 'all';
  category: ChatFlagCategory | 'all';
  source: ChatFlagSource | 'all';
  assignedTo: string;
  from?: string;
  to?: string;
  sort: ChatFlagSort;
  page: number;
  limit: number;
}

const SORTS: Record<ChatFlagSort, Record<string, 1 | -1>> = {
  newest: { createdAt: -1, _id: -1 },
  oldest: { createdAt: 1, _id: 1 },
  severity: { severityRank: -1, createdAt: -1, _id: -1 },
  status: { statusRank: 1, createdAt: -1, _id: -1 },
};

const NOTHING = { _id: null };

/** What the text searches for: an exact reference, id or email address. Never part of one. */
const searchCondition = async (text: string, viewer: Viewer): Promise<{ kind: string; filter: Record<string, unknown> }> => {
  if (/^FLG-/i.test(text)) return { kind: 'reference', filter: { reference: text.toUpperCase() } };
  if (OBJECT_ID_RE.test(text)) {
    const id = new mongoose.Types.ObjectId(text);
    return { kind: 'id', filter: { $or: [{ conversation: id }, { user: id }, { _id: id }] } };
  }
  if (EMAIL_RE.test(text)) {
    if (viewer.level === 'support') {
      await recordRefusal(viewer, { action: 'flags_searched', result: 'denied', reason: 'Support admins can’t search by email address' });
      throw forbidden('You can’t search by email address. Use the flag, conversation or customer id.');
    }
    const user = await User.findOne({ email: text.toLowerCase() }).select('_id').lean<{ _id: Id }>();
    return { kind: 'email', filter: user ? { user: user._id } : NOTHING };
  }
  return { kind: 'other', filter: NOTHING };
};

export const listFlags = async (viewer: Viewer, q: FlagFilters) => {
  const and: Record<string, unknown>[] = [scopeOf(viewer)];
  let kind = '';
  if (q.search) {
    const search = await searchCondition(q.search, viewer);
    kind = search.kind;
    and.push(search.filter);
  }
  if (q.status === 'open') and.push({ open: true });
  else if (q.status === 'overdue') and.push({ open: true, dueAt: { $lt: new Date() } });
  else if (q.status !== 'all') and.push({ status: q.status });
  if (q.severity !== 'all') and.push({ severity: q.severity });
  if (q.category !== 'all') and.push({ category: q.category });
  if (q.source !== 'all') and.push({ 'detections.source': q.source });
  if (q.assignedTo === 'none') and.push({ assignedTo: null });
  else if (q.assignedTo) and.push({ assignedTo: new mongoose.Types.ObjectId(q.assignedTo === 'me' ? viewer.id : q.assignedTo) });
  const days = betweenDays(q.from, q.to);
  if (days) and.push({ createdAt: days });
  const filter = { $and: and };

  const [rows, total] = await Promise.all([
    FlaggedChat.find(filter)
      .sort(SORTS[q.sort])
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .select(LIST_FIELDS)
      .lean<FlagDoc[]>(),
    FlaggedChat.countDocuments(filter),
  ]);
  // What was searched for can be an email address: the log says what kind of thing it was.
  if (kind) await recordAccess(viewer, { action: 'flags_searched', newState: { searchedBy: kind, found: total } });
  const people = await peopleOf(rows.flatMap((r) => [r.user, r.assignedTo]));
  return { flags: rows.map((r) => summaryJson(r, viewer, people)), total, page: q.page, pages: Math.ceil(total / q.limit) };
};

// ---------- One flag ----------

/** The flag when this admin may do that with it. Otherwise the attempt is recorded and refused. */
export const openFlag = async (viewer: Viewer, id: string, need: keyof ChatFlagPermissions | 'see', action: AccessEvent['action']): Promise<FlagDoc> => {
  const flag = await FlaggedChat.findById(id).lean<FlagDoc>();
  if (!flag) {
    await recordRefusal(viewer, { action, result: 'failed', reason: 'No such flag' });
    throw flagNotFound();
  }
  const allowed = need === 'see' ? canSee(viewer, flag) : permissionsFor(viewer, flag)[need];
  if (allowed) return flag;
  // Allowed in general, but not in the state the flag is in: a conflict, not a refusal.
  const other = permissionsFor(viewer, { ...flag, open: !flag.open });
  if (need !== 'see' && other[need] && viewer.level !== 'support') {
    await recordRefusal(viewer, { action, result: 'failed', flag, reason: flag.open ? 'The flag is still open' : 'The flag is already closed', previousState: { status: flag.status } });
    throw conflict(flag.open ? 'This flag is still open.' : 'This flag is already closed.');
  }
  await recordRefusal(viewer, { action, result: 'denied', flag, reason: 'Not allowed for this access level' });
  throw forbidden(need === 'read' ? 'You don’t have access to this conversation' : undefined);
};

export const flagDetails = async (viewer: Viewer, id: string): Promise<BeforeJson<ChatFlagDetails>> => {
  const f = await FlaggedChat.findById(id).lean<FlagDoc>();
  if (!f || !canSee(viewer, f)) throw flagNotFound();
  const can = permissionsFor(viewer, f);
  const [conversation, assignments, notes] = await Promise.all([
    AssistantConversation.findById(f.conversation).select('messageCount language').lean<{ messageCount: number; language: string }>(),
    FlaggedChatAssignment.find({ flag: f._id }).sort({ createdAt: -1 }).limit(100).lean<{ _id: Id; assignedBy: Id; assignedTo: Id | null; reason: string; createdAt: Date }[]>(),
    can.read ? FlaggedChatNote.find({ flag: f._id }).sort({ createdAt: -1 }).limit(200).lean<{ _id: Id; author: Id; text: string; createdAt: Date }[]>() : [],
  ]);
  const people = await peopleOf([
    f.user,
    f.assignedTo,
    f.reviewStartedBy,
    f.closedBy,
    ...f.escalations.map((e) => e.by),
    ...assignments.flatMap((a) => [a.assignedBy, a.assignedTo]),
    ...notes.map((n) => n.author),
  ]);
  return {
    ...summaryJson(f, viewer, people),
    conversation: {
      id: String(f.conversation),
      available: Boolean(conversation),
      startedAt: f.conversationStartedAt,
      messageCount: conversation?.messageCount ?? f.evidence.length,
      language: conversation?.language ?? '',
      assistantModel: assistantConfig().model,
    },
    detections: f.detections.map((d) => ({ ruleId: d.ruleId, source: d.source, reason: d.reason, severity: d.severity, score: d.score, messageId: String(d.message), at: d.at })),
    reviewStartedAt: f.reviewStartedAt,
    reviewStartedBy: personJson(f.reviewStartedBy, people),
    // What reviewers wrote can be about the conversation.
    escalations: f.escalations.map((e) => ({ team: e.team, reason: can.read ? e.reason : '', by: personJson(e.by, people), at: e.at })),
    closedAt: f.closedAt,
    closedBy: personJson(f.closedBy, people),
    closingNote: can.read ? f.closingNote : '',
    assignments: assignments.map((a) => ({ id: String(a._id), assignedTo: personJson(a.assignedTo, people), assignedBy: personJson(a.assignedBy, people), reason: can.read ? a.reason : '', at: a.createdAt })),
    notes: notes.map((n) => ({ id: String(n._id), text: n.text, author: personJson(n.author, people), at: n.createdAt })),
  };
};

/** GET /:id: recorded, then answered. */
export const viewFlag = async (viewer: Viewer, id: string) => {
  const flag = await openFlag(viewer, id, 'see', 'flag_opened');
  await recordAccess(viewer, { action: 'flag_opened', flag });
  return flagDetails(viewer, id);
};

// ---------- The conversation ----------

const PAGE = 100;
/** The most messages a search or an export goes through. */
const MOST = 2000;

interface Message {
  _id: Id;
  role: 'user' | 'assistant';
  content: string;
  createdAt: Date;
}
const MESSAGE_FIELDS = 'role content createdAt';
const IN_ORDER = { createdAt: 1, _id: 1 } as const;

const keptMessages = (f: FlagDoc): Message[] =>
  f.evidence.map((e) => ({ _id: e.message, role: e.role, content: e.text, createdAt: e.at })).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || String(a._id).localeCompare(String(b._id)));

/** The conversation as it is, or the messages kept with the flag when it is gone. */
const transcript = async (f: FlagDoc, { page = 1, limit = PAGE } = {}) => {
  const filter = { conversation: f.conversation };
  const total = await AssistantMessage.countDocuments(filter);
  if (!total) {
    const kept = keptMessages(f);
    return { messages: kept.slice((page - 1) * limit, page * limit), total: kept.length, retainedOnly: true };
  }
  const messages = await AssistantMessage.find(filter)
    .sort(IN_ORDER)
    .skip((page - 1) * limit)
    .limit(limit)
    .select(MESSAGE_FIELDS)
    .lean<Message[]>();
  return { messages, total, retainedOnly: false };
};

const messageJson = (m: Message, f: FlagDoc): BeforeJson<ChatFlagMessage> => {
  const found = f.detections.filter((d) => d.message.equals(m._id));
  return {
    id: String(m._id),
    sender: m.role === 'user' ? 'customer' : 'assistant',
    ...maskText(m.content),
    at: m.createdAt,
    flagged: found.length > 0,
    reasons: found.map((d) => ({ ruleId: d.ruleId, reason: d.reason, severity: d.severity, source: d.source, detail: d.detail })),
  };
};

const PURPOSES: Record<ChatAccessPurpose, string> = {
  flag_review: 'Reviewing the flag',
  escalation: 'Working on an escalation',
  customer_request: 'Answering a customer’s request',
  quality_check: 'Quality check of the detection',
};

export const viewConversation = async (viewer: Viewer, id: string, { purpose, page }: { purpose: ChatAccessPurpose; page: number }) => {
  const flag = await openFlag(viewer, id, 'read', 'conversation_viewed');
  await recordAccess(viewer, { action: 'conversation_viewed', flag, reason: PURPOSES[purpose], newState: { page } });
  const t = await transcript(flag, { page });
  return { messages: t.messages.map((m) => messageJson(m, flag)), retainedOnly: t.retainedOnly, total: t.total, page, pages: Math.max(1, Math.ceil(t.total / PAGE)) };
};

/** Which messages contain a text. In what the reader sees: a masked number can't be found by guessing it. */
export const searchConversation = async (viewer: Viewer, id: string, { text, purpose }: { text: string; purpose: ChatAccessPurpose }) => {
  const flag = await openFlag(viewer, id, 'read', 'content_searched');
  const { messages } = await transcript(flag, { limit: MOST });
  const wanted = text.toLowerCase();
  const messageIds = messages.filter((m) => maskText(m.content).text.toLowerCase().includes(wanted)).map((m) => String(m._id));
  await recordAccess(viewer, { action: 'content_searched', flag, reason: PURPOSES[purpose], newState: { found: messageIds.length } });
  return { messageIds };
};

/** One message with its contact details. Card numbers and passwords stay hidden. */
export const revealMessage = async (viewer: Viewer, id: string, messageId: string, purpose: ChatAccessPurpose) => {
  const flag = await openFlag(viewer, id, 'read', 'message_viewed');
  const message =
    (await AssistantMessage.findOne({ _id: messageId, conversation: flag.conversation }).select(MESSAGE_FIELDS).lean<Message>()) ?? keptMessages(flag).find((m) => String(m._id) === messageId);
  if (!message) {
    await recordRefusal(viewer, { action: 'message_viewed', result: 'failed', flag, reason: 'No such message in this conversation' });
    throw new ChatFlagProblem(404, 'NOT_FOUND', 'This message isn’t part of the conversation');
  }
  await recordAccess(viewer, { action: 'message_viewed', flag, reason: PURPOSES[purpose], newState: { message: messageId } });
  return { messageId, text: maskText(message.content, { reveal: true }).text };
};

/** One conversation as a text file, masked. There is no export of several. */
export const exportConversation = async (viewer: Viewer, id: string, reason: string) => {
  const flag = await openFlag(viewer, id, 'export', 'conversation_exported');
  const t = await transcript(flag, { limit: MOST });
  await recordAccess(viewer, { action: 'conversation_exported', flag, reason, newState: { messages: t.messages.length } });
  const flagged = new Map(flag.detections.map((d) => [String(d.message), d.reason]));
  const lines = [
    `Flagged conversation ${flag.reference}`,
    `Conversation: ${flag.conversation}`,
    `Category: ${flag.category.replaceAll('_', ' ')} (${flag.severity})`,
    `Status: ${flag.status.replaceAll('_', ' ')}`,
    `Exported by ${viewer.name} on ${new Date().toISOString()}. This export is recorded.`,
    'Confidential. Contact details, card numbers and passwords are masked.',
    ...(t.retainedOnly ? ['The conversation was deleted: only the messages kept with the flag are here.'] : []),
    ...(t.total > t.messages.length ? [`Only the first ${t.messages.length} of ${t.total} messages.`] : []),
    '',
    ...t.messages.flatMap((m) => [
      `[${m.createdAt.toISOString()}] ${m.role === 'user' ? 'Customer' : 'Assistant'}${flagged.has(String(m._id)) ? ` (FLAGGED: ${flagged.get(String(m._id))})` : ''}`,
      maskText(m.content).text,
      '',
    ]),
  ];
  return { fileName: `${flag.reference}.txt`, content: lines.join('\n') };
};
