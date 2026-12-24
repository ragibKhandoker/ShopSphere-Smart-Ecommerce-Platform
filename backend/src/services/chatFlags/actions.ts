import type { ChatFlagAuditAction, ChatFlagPermissions, ChatFlagTeam } from '@shopsphere/shared';
import mongoose from 'mongoose';
import FlaggedChat, { CHAT_FLAG_STATUSES } from '../../models/FlaggedChat.ts';
import FlaggedChatAssignment from '../../models/FlaggedChatAssignment.ts';
import FlaggedChatNote from '../../models/FlaggedChatNote.ts';
import User from '../../models/User.js';
import { canBeAssigned, chatAccessLevel, ChatFlagProblem, conflict, type Viewer } from './access.ts';
import { recordAccess, recordRefusal } from './accessLog.ts';
import { tellAssigned, tellEscalated } from './notices.ts';
import { flagDetails, openFlag, type FlagDoc } from './review.ts';
import { maskText } from './sensitive.ts';
import { chatFlagSettings } from './settings.ts';

// What reviewers do with a flag (docs/FLAGGED_CHATS.md). Each step: may they, is the flag in the right state, record it,
// do it. The change only happens on the flag as it was read; when somebody else was faster, a second record says
// that it failed. Nobody's account is touched by any of this, and the conversation never changes.

const rank = (status: FlagDoc['status']) => ({ status, statusRank: CHAT_FLAG_STATUSES.indexOf(status) });
const CHANGED = 'Somebody else changed this flag meanwhile. Look at it again before you go on.';
const isTaken = (err: unknown) => (err as { code?: number }).code === 11000;

/** Free text of an admin, without what must not be written down. */
const clean = (text: string) => maskText(text).text;

interface Change {
  need: keyof ChatFlagPermissions;
  action: ChatFlagAuditAction;
  reason: string;
  from: FlagDoc['status'][];
  /** What the record says it was and becomes. */
  previous: (f: FlagDoc) => Record<string, string | number | null>;
  next: Record<string, string | number | null>;
  update: (now: Date, f: FlagDoc) => Record<string, unknown>;
}

const apply = async (viewer: Viewer, id: string, c: Change) => {
  const flag = await openFlag(viewer, id, c.need, c.action);
  if (!c.from.includes(flag.status)) {
    await recordRefusal(viewer, { action: c.action, result: 'failed', flag, reason: 'Not possible in this status', previousState: { status: flag.status } });
    throw conflict(`This can’t be done with a flag that is ${flag.status.replaceAll('_', ' ')}.`);
  }
  const event = { action: c.action, flag, reason: c.reason, previousState: c.previous(flag), newState: c.next };
  await recordAccess(viewer, event);
  const now = new Date();
  let changed = 0;
  let message = CHANGED;
  try {
    ({ modifiedCount: changed } = await FlaggedChat.updateOne({ _id: flag._id, status: flag.status, assignedTo: flag.assignedTo ?? null }, c.update(now, flag)));
  } catch (err) {
    if (!isTaken(err)) {
      await recordRefusal(viewer, { ...event, result: 'failed', reason: 'The change could not be saved' });
      throw err;
    }
    message = 'This conversation already has another open flag of the same category. Continue there.';
  }
  if (!changed) {
    await recordRefusal(viewer, { ...event, result: 'failed', reason: 'The flag had changed meanwhile' });
    throw conflict(message);
  }
  return { flag, now };
};

const statusOf = (f: FlagDoc) => ({ status: f.status });
const OPEN: FlagDoc['status'][] = ['new', 'under_review', 'escalated'];

/** "Under review": also how a super admin opens a closed flag again, with a reason. */
export const startReview = async (viewer: Viewer, id: string, reason: string) => {
  const current = await FlaggedChat.findById(id).select('open').lean<{ open: boolean }>();
  if (current && !current.open) {
    if (!reason) throw new ChatFlagProblem(400, 'VALIDATION_ERROR', 'Say why this flag is opened again', 'reason');
    const { dueHours } = await chatFlagSettings();
    await apply(viewer, id, {
      need: 'reopen',
      action: 'reopened',
      reason,
      from: ['resolved', 'dismissed'],
      previous: statusOf,
      next: { status: 'under_review' },
      update: (now, f) => ({ $set: { ...rank('under_review'), open: true, closedAt: null, closedBy: null, closingNote: '', dueAt: new Date(now.getTime() + dueHours[f.severity] * 3_600_000), overdueNotifiedAt: null } }),
    });
  } else {
    await apply(viewer, id, {
      need: 'work',
      action: 'review_started',
      reason,
      from: ['new', 'escalated'],
      previous: statusOf,
      next: { status: 'under_review' },
      update: (now, f) => ({ $set: { ...rank('under_review'), ...(!f.reviewStartedAt && { reviewStartedAt: now, reviewStartedBy: viewer.id }) } }),
    });
  }
  return flagDetails(viewer, id);
};

export const assignFlag = async (viewer: Viewer, id: string, to: string | null, reason: string) => {
  const flag = await openFlag(viewer, id, 'assign', 'assigned');
  const assignee = to ? await chatAccessLevel(to) : null;
  if (to && !(assignee?.level && canBeAssigned(assignee.level, viewer.level, flag.teams))) {
    await recordRefusal(viewer, { action: 'assigned', result: 'denied', flag, reason: 'That admin may not work on this flag', newState: { assignedTo: to } });
    throw new ChatFlagProblem(400, 'VALIDATION_ERROR', 'This admin doesn’t have access to flags like this one', 'assignedTo');
  }
  if (String(flag.assignedTo ?? '') === (to ?? '')) throw conflict(to ? 'This flag is already assigned to them.' : 'This flag isn’t assigned to anybody.');
  const { now } = await apply(viewer, id, {
    need: 'assign',
    action: 'assigned',
    reason,
    from: OPEN,
    previous: (f) => ({ assignedTo: f.assignedTo ? String(f.assignedTo) : null }),
    next: { assignedTo: to },
    // A support admin reads the conversation only of what a super admin gave them.
    update: () => ({ $set: { assignedTo: to, contentFor: assignee?.level === 'support' ? to : null } }),
  });
  await FlaggedChatAssignment.create({ flag: flag._id, assignedBy: viewer.id, assignedTo: to, reason: clean(reason) });
  if (to && to !== viewer.id) await tellAssigned(flag, to, now);
  return flagDetails(viewer, id);
};

export const addNote = async (viewer: Viewer, id: string, text: string) => {
  const flag = await openFlag(viewer, id, 'work', 'note_added');
  await recordAccess(viewer, { action: 'note_added', flag, newState: { length: text.length } });
  // Contact details may be needed in a note; card numbers and passwords never are.
  await FlaggedChatNote.create({ flag: flag._id, author: new mongoose.Types.ObjectId(viewer.id), text: maskText(text, { reveal: true }).text });
  return flagDetails(viewer, id);
};

export const escalateFlag = async (viewer: Viewer, id: string, team: ChatFlagTeam, reason: string) => {
  const { flag, now } = await apply(viewer, id, {
    need: 'work',
    action: 'escalated',
    reason,
    from: OPEN,
    previous: (f) => ({ status: f.status, teams: f.teams.join(', ') }),
    next: { status: 'escalated', team },
    update: (at) => ({ $set: rank('escalated'), $addToSet: { teams: team }, $push: { escalations: { $each: [{ team, reason: clean(reason), by: viewer.id, at }], $slice: -50 } } }),
  });
  await tellEscalated(flag, team, viewer.id, now);
  return flagDetails(viewer, id);
};

/** Resolve (what was done) and dismiss (why it was no problem). What was detected stays as it is. */
export const closeFlag = async (viewer: Viewer, id: string, status: 'resolved' | 'dismissed', note: string) => {
  await apply(viewer, id, {
    need: 'close',
    action: status,
    reason: note,
    from: OPEN,
    previous: statusOf,
    next: { status },
    update: (now, f) => ({
      $set: {
        ...rank(status),
        open: false,
        closedAt: now,
        closedBy: viewer.id,
        closingNote: clean(note),
        dueAt: null,
        contentFor: null,
        ...(!f.reviewStartedAt && { reviewStartedAt: now, reviewStartedBy: viewer.id }),
      },
    }),
  });
  return flagDetails(viewer, id);
};

/** Who a flag can be given to. */
export const assigneesFor = async (viewer: Viewer, id: string) => {
  const flag = await openFlag(viewer, id, 'assign', 'assigned');
  const admins = await User.find({ role: 'admin', isActive: { $ne: false }, chatAccess: { $ne: null } })
    .select('name +chatAccess')
    .sort({ name: 1 })
    .limit(200)
    .lean<{ _id: mongoose.Types.ObjectId; name: string; chatAccess: Viewer['level'] }[]>();
  return admins.filter((a) => a.chatAccess && canBeAssigned(a.chatAccess, viewer.level, flag.teams)).map((a) => ({ id: String(a._id), name: a.name, level: a.chatAccess }));
};
