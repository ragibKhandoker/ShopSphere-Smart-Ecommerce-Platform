import type { ApiErrorCode, ChatAccessLevel, ChatFlagCategory, ChatFlagPermissions, ChatFlagTeam } from '@shopsphere/shared';
import mongoose from 'mongoose';
import User from '../../models/User.js';
import type { AccessActor } from './accessLog.ts';

// Who may do what with flagged chats (docs/FLAGGED_CHATS.md). Being an admin is not enough: an admin needs a level
// (User.chatAccess), given by a super admin.
//
//   super       everything, the access log, the settings and who has access
//   security    flags of the security team: read, work, assign, close, export
//   compliance  the same for the compliance team
//   support     what the list shows, for every flag. The conversation only of a flag a super admin gave them, while
//               it is open; they can't close or export it.

export const CHAT_ACCESS_LEVELS: ChatAccessLevel[] = ['super', 'security', 'compliance', 'support'];

export interface Viewer extends AccessActor {
  id: string;
  level: ChatAccessLevel;
}

/** What decides about access to a flag. */
export interface AccessFlag {
  teams: ChatFlagTeam[];
  open: boolean;
  contentFor?: unknown;
}

const TEAMS_OF: Record<ChatFlagCategory, ChatFlagTeam[]> = {
  prompt_injection: ['security'],
  security_violation: ['security'],
  suspicious_activity: ['security'],
  privacy_violation: ['security', 'compliance'],
  abusive_content: ['compliance'],
  restricted_content: ['compliance'],
  policy_violation: ['compliance'],
  other: ['compliance'],
};
export const teamsOf = (category: ChatFlagCategory) => TEAMS_OF[category];

/** The level of an admin account that can sign in; null: no access. */
export const chatAccessLevel = async (userId: string): Promise<{ level: ChatAccessLevel | null; name: string }> => {
  const user = await User.findOne({ _id: userId, role: 'admin', isActive: { $ne: false } })
    .select('name +chatAccess')
    .lean<{ name: string; chatAccess?: ChatAccessLevel | null }>();
  return { level: user?.chatAccess ?? null, name: user?.name ?? '' };
};

const inTeam = (level: ChatAccessLevel, teams: ChatFlagTeam[]) => level === 'super' || ((level === 'security' || level === 'compliance') && teams.includes(level));

/** The flags that exist for this admin: the condition every list and count uses. */
export const scopeOf = ({ level }: Pick<Viewer, 'level'>): Record<string, unknown> => (level === 'super' || level === 'support' ? {} : { teams: level });

/** Whether the flag exists for this admin at all. */
export const canSee = ({ level }: Pick<Viewer, 'level'>, flag: AccessFlag) => level === 'support' || inTeam(level, flag.teams);

export const permissionsFor = ({ id, level }: Pick<Viewer, 'id' | 'level'>, flag: AccessFlag): ChatFlagPermissions => {
  if (level === 'support') {
    const theirs = flag.open && Boolean(flag.contentFor) && String(flag.contentFor) === id;
    return { read: theirs, work: theirs, close: false, assign: false, export: false, reopen: false, audit: false };
  }
  const mine = inTeam(level, flag.teams);
  const isSuper = level === 'super';
  return { read: mine, work: mine && flag.open, close: mine && flag.open, assign: mine && flag.open, export: mine, reopen: isSuper && !flag.open, audit: isSuper };
};

/** Whether a flag can be given to somebody of this level, by somebody of that level. */
export const canBeAssigned = (level: ChatAccessLevel, by: ChatAccessLevel, teams: ChatFlagTeam[]) => (level === 'support' ? by === 'super' : inTeam(level, teams));

/** Who hears about a flag: its teams and the super admins. Never support, never admins without access. */
export const teamAdmins = async (teams: ChatFlagTeam[]) =>
  (await User.find({ role: 'admin', isActive: { $ne: false }, chatAccess: { $in: ['super', ...teams] } }).select('_id').lean<{ _id: mongoose.Types.ObjectId }[]>()).map((u) => u._id);

/** A refusal the controller answers with. */
export class ChatFlagProblem extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly field?: string;
  constructor(status: number, code: ApiErrorCode, message: string, field?: string) {
    super(message);
    this.name = 'ChatFlagProblem';
    this.status = status;
    this.code = code;
    this.field = field;
  }
}
export const flagNotFound = () => new ChatFlagProblem(404, 'CHAT_FLAG_NOT_FOUND', 'Flagged conversation not found');
export const forbidden = (message = 'You don’t have access to this') => new ChatFlagProblem(403, 'FORBIDDEN', message);
export const conflict = (message: string) => new ChatFlagProblem(409, 'CHAT_FLAG_CONFLICT', message);
