import type { ChatFlagCategory, ChatFlagSeverity, ChatFlagTeam } from '@shopsphere/shared';
import { chatFlagAssignedNotice, chatFlagEscalatedNotice, chatFlagOverdueNotice, newChatFlagNotice } from '../../views/notifications/chatFlags.ts';
import { tell } from '../noticeDelivery.ts';
import { teamAdmins } from './access.ts';

// News about flagged chats, only for admins who may see that flag (docs/FLAGGED_CHATS.md). On the site and by email;
// what they say is a reference, a category and a severity: never a customer or a word of a conversation.

export interface NoticeFlag {
  _id: unknown;
  reference: string;
  category: ChatFlagCategory;
  severity: ChatFlagSeverity;
  teams: ChatFlagTeam[];
}
const about = (f: NoticeFlag) => ({ id: String(f._id), reference: f.reference, category: f.category, severity: f.severity });
const everybody = async (ids: unknown[], key: string, notice: Parameters<typeof tell>[2]) => {
  await Promise.all(ids.map((id) => tell(id, key, notice)));
};

/** High and critical only, once for each of the two. */
export const tellNewFlag = async (f: NoticeFlag) => {
  if (f.severity !== 'high' && f.severity !== 'critical') return;
  await everybody(await teamAdmins(f.teams), `chat-flag:${f._id}:${f.severity}`, newChatFlagNotice(about(f)));
};
export const tellAssigned = (f: NoticeFlag, to: string, at: Date) => tell(to, `chat-flag:${f._id}:assigned:${at.getTime()}`, chatFlagAssignedNotice(about(f)));
export const tellEscalated = async (f: NoticeFlag, team: ChatFlagTeam, by: string, at: Date) => {
  const ids = (await teamAdmins([team])).filter((id) => String(id) !== by);
  await everybody(ids, `chat-flag:${f._id}:escalated:${at.getTime()}`, chatFlagEscalatedNotice(about(f), team));
};
export const tellOverdue = async (f: NoticeFlag & { assignedTo: unknown }) => {
  const ids = f.assignedTo ? [f.assignedTo] : await teamAdmins(f.teams);
  await everybody(ids, `chat-flag:${f._id}:overdue`, chatFlagOverdueNotice(about(f)));
};
