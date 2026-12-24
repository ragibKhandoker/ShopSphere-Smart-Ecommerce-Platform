import type { ChatAccessLevel, ChatFlagSettings } from '@shopsphere/shared';
import mongoose from 'mongoose';
import FlaggedChat from '../../models/FlaggedChat.ts';
import FlaggedChatAssignment from '../../models/FlaggedChatAssignment.ts';
import User from '../../models/User.js';
import { ChatFlagProblem, conflict, type Viewer } from './access.ts';
import { recordAccess, recordRefusal, SYSTEM_ACTOR, type AccessActor } from './accessLog.ts';
import { chatFlagSettings, saveChatFlagSettings } from './settings.ts';

// Super admins only (docs/FLAGGED_CHATS.md): who has access, and how the system flags.

interface AdminDoc {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  isActive?: boolean;
  chatAccess?: ChatAccessLevel | null;
}

const ACTIVE = { role: 'admin', isActive: { $ne: false }, deletedAt: null, deletionScheduledAt: null };

export const listChatAdmins = async () => {
  const admins = await User.find({ role: 'admin', deletedAt: null }).select('name email isActive +chatAccess').sort({ name: 1, _id: 1 }).limit(500).lean<AdminDoc[]>();
  return admins.map((a) => ({ id: String(a._id), name: a.name, email: a.email, level: a.chatAccess ?? null, isActive: a.isActive !== false }));
};

const LAST_SUPER = 'Somebody has to manage this: give another admin super access first.';

/** Gives an admin a level or takes it away. Also used by scripts/chatAccess.ts. */
export const setChatAccess = async (actor: AccessActor, adminId: string, level: ChatAccessLevel | null) => {
  const admin = await User.findOne({ _id: adminId, role: 'admin', deletedAt: null }).select('name email isActive +chatAccess').lean<AdminDoc>();
  if (!admin) throw new ChatFlagProblem(404, 'NOT_FOUND', 'Admin account not found');
  const before = admin.chatAccess ?? null;
  if (before === level) return;
  if (before === 'super' && !(await User.exists({ ...ACTIVE, chatAccess: 'super', _id: { $ne: admin._id } }))) {
    await recordRefusal(actor, { action: 'access_changed', result: 'failed', reason: 'The last super admin', previousState: { admin: adminId, level: before }, newState: { level } });
    throw conflict(LAST_SUPER);
  }
  await recordAccess(actor, { action: 'access_changed', previousState: { admin: adminId, level: before }, newState: { admin: adminId, level: level ?? 'none' } });
  await User.updateOne({ _id: admin._id }, { $set: { chatAccess: level } });
  // Two super admins removing each other at the same moment: put it back.
  if (before === 'super' && !(await User.exists({ ...ACTIVE, chatAccess: 'super' }))) {
    await User.updateOne({ _id: admin._id }, { $set: { chatAccess: before } });
    await recordRefusal(actor, { action: 'access_changed', result: 'failed', reason: 'The last super admin', newState: { admin: adminId, level: before } });
    throw conflict(LAST_SUPER);
  }

  // What they were working on, when they may not work on it any more.
  const lost = { open: true, assignedTo: admin._id, ...(level === 'security' || level === 'compliance' ? { teams: { $ne: level } } : {}) };
  if (level === 'super') {
    await FlaggedChat.updateMany({ contentFor: admin._id }, { $set: { contentFor: null } });
    return;
  }
  const flags = await FlaggedChat.find(lost).select('_id').lean<{ _id: mongoose.Types.ObjectId }[]>();
  await FlaggedChat.updateMany({ _id: { $in: flags.map((f) => f._id) }, assignedTo: admin._id }, { $set: { assignedTo: null } });
  await FlaggedChat.updateMany({ contentFor: admin._id }, { $set: { contentFor: null } });
  const by = actor.id ?? adminId;
  for (const f of flags) await FlaggedChatAssignment.create({ flag: f._id, assignedBy: by, assignedTo: null, reason: 'Their access was changed' });
};

export const updateChatFlagSettings = async (viewer: Viewer, next: ChatFlagSettings) => {
  const before = await chatFlagSettings({ fresh: true });
  const flat = (s: ChatFlagSettings) => ({
    enabled: s.enabled ? 'on' : 'off',
    scores: [s.flagScore, s.mediumScore, s.highScore, s.criticalScore].join('/'),
    repeatedAbuse: s.repeatedAbuse,
    dueHours: [s.dueHours.low, s.dueHours.medium, s.dueHours.high, s.dueHours.critical].join('/'),
    retentionDays: s.retentionDays,
    disabledRules: s.disabledRules.join(', '),
  });
  await recordAccess(viewer, { action: 'settings_changed', previousState: flat(before), newState: flat(next) });
  return saveChatFlagSettings(next, viewer.id);
};

/**
 * Somebody has to give the first levels: while no admin has super access, the store's own admin account (ADMIN_EMAIL)
 * gets it. Called when the server starts.
 */
export const ensureChatSuperAdmin = async (): Promise<string | null> => {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  if (!email || (await User.exists({ ...ACTIVE, chatAccess: 'super' }))) return null;
  const admin = await User.findOne({ ...ACTIVE, email }).select('_id').lean<{ _id: mongoose.Types.ObjectId }>();
  if (!admin) return null;
  await setChatAccess(SYSTEM_ACTOR, String(admin._id), 'super');
  return email;
};
