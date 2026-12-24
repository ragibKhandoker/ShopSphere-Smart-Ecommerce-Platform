import mongoose from 'mongoose';
import AssistantConversation from '../../models/AssistantConversation.ts';
import FlaggedChat from '../../models/FlaggedChat.ts';
import FlaggedChatAssignment from '../../models/FlaggedChatAssignment.ts';
import FlaggedChatNote from '../../models/FlaggedChatNote.ts';
import { DAY_MS } from '../../utils/days.ts';
import { pruneAccessLog } from './accessLog.ts';
import { tellOverdue } from './notices.ts';
import type { FlagDoc } from './review.ts';
import { chatFlagSettings } from './settings.ts';

// The background work of flagged chats (docs/FLAGGED_CHATS.md), run by services/accountJobs.ts, and what happens to
// flags when an account is closed.

const EVERY_MS = 5 * 60_000;
let last = 0;

/** Tells whoever should be reviewing it, once per flag. */
export const tellOverdueFlags = async (now = new Date()) => {
  const late = await FlaggedChat.find({ open: true, dueAt: { $lt: now }, overdueNotifiedAt: null })
    .sort({ dueAt: 1 })
    .limit(50)
    .select('reference category severity teams assignedTo')
    .lean<FlagDoc[]>();
  let told = 0;
  for (const flag of late) {
    // Claimed first: several servers can run this.
    const { modifiedCount } = await FlaggedChat.updateOne({ _id: flag._id, open: true, overdueNotifiedAt: null }, { $set: { overdueNotifiedAt: now } }, { timestamps: false });
    if (!modifiedCount) continue;
    await tellOverdue(flag);
    told++;
  }
  return told;
};

type Id = mongoose.Types.ObjectId;
/** Around the append-only models, on purpose: what belongs to a flag goes with it. */
const deleteNotes = async (flags: Id[]) => (await FlaggedChatNote.collection.deleteMany({ flag: { $in: flags } })).deletedCount;

/** Closed flags past the retention period, with their kept messages, notes and assignments. Open ones stay. */
export const removeOldFlags = async (now = new Date()) => {
  const { retentionDays } = await chatFlagSettings();
  const old = await FlaggedChat.find({ open: false, closedAt: { $lt: new Date(now.getTime() - retentionDays * DAY_MS) } })
    .select('_id')
    .limit(1000)
    .lean<{ _id: Id }[]>();
  if (!old.length) return 0;
  const ids = old.map((f) => f._id);
  await deleteNotes(ids);
  await FlaggedChatAssignment.collection.deleteMany({ flag: { $in: ids } });
  // Still closed: one that was opened again meanwhile keeps its flag.
  return (await FlaggedChat.deleteMany({ _id: { $in: ids }, open: false })).deletedCount;
};

/** A round of the jobs; does nothing when the last one was less than five minutes ago. */
export const runChatFlagJobs = async () => {
  if (Date.now() - last < EVERY_MS) return;
  last = Date.now();
  await tellOverdueFlags();
  const flags = await removeOldFlags();
  const records = await pruneAccessLog();
  if (flags) console.log(`[flagged-chats] ${flags} closed flags past their retention period removed`);
  if (records) console.log(`[flagged-chats] ${records} access records past their retention period removed`);
};

/**
 * An account is deleted (services/accountClosure.ts, before its conversations go): its flags stay as numbers, without
 * the person, their messages and what reviewers noted about them.
 */
export const forgetChatFlagsOf = async (userId: string | Id) => {
  const user = new mongoose.Types.ObjectId(String(userId));
  const conversations = await AssistantConversation.find({ user }).distinct('_id');
  const filter = { $or: [{ user }, { conversation: { $in: conversations } }] };
  const ids = (await FlaggedChat.find(filter).select('_id').lean<{ _id: Id }[]>()).map((f) => f._id);
  if (!ids.length) return 0;
  await deleteNotes(ids);
  await FlaggedChat.updateMany({ _id: { $in: ids } }, { $set: { user: null, evidence: [], closingNote: '', 'detections.$[].detail': '', 'escalations.$[].reason': 'Removed with the account' } });
  return ids.length;
};
