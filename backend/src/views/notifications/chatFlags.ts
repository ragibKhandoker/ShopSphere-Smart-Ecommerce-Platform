import type { ChatFlagCategory, ChatFlagSeverity, ChatFlagTeam } from '@shopsphere/shared';
import type { Notice } from './index.ts';

// Notices about flagged assistant chats, for the admins who may see them (docs/FLAGGED_CHATS.md). They also go out by
// email and as a push message, so they say as little as possible: no customer, no words from the conversation.

export interface AboutFlag {
  id: string;
  reference: string;
  category: ChatFlagCategory;
  severity: ChatFlagSeverity;
}

const words = (v: string) => v.replaceAll('_', ' ');
const capital = (v: string) => v.charAt(0).toUpperCase() + v.slice(1);
const notice = (f: AboutFlag, title: string, message: string): Notice => ({ type: 'chat_flag', preference: null, title, message, link: `/admin/flagged-chats/${f.id}` });

export const newChatFlagNotice = (f: AboutFlag) => notice(f, `${capital(f.severity)} flagged conversation`, `${f.reference} was flagged by the system as ${words(f.category)} and is waiting for a review.`);
export const chatFlagAssignedNotice = (f: AboutFlag) => notice(f, 'Flagged conversation assigned to you', `${f.reference} (${words(f.category)}, ${f.severity}) is yours to review.`);
export const chatFlagEscalatedNotice = (f: AboutFlag, team: ChatFlagTeam) => notice(f, 'Flagged conversation escalated', `${f.reference} (${words(f.category)}, ${f.severity}) was escalated to the ${team} team.`);
export const chatFlagOverdueNotice = (f: AboutFlag) => notice(f, 'Flagged conversation overdue', `The review of ${f.reference} (${words(f.category)}, ${f.severity}) is past its deadline.`);
