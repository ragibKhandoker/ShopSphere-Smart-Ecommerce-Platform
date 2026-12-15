// Small helpers for the chat pages (components/chat).
import type { ChatMessage, ChatPerson, Conversation, MessageStatus } from '../types/chat.ts';
import type { Presence } from '../context/ChatContext.tsx';
import { timeAgo } from './relativeTime.ts';

export const MAX_MESSAGE_LENGTH = 2000;

/** A message being sent from this tab, shown before the server has it. */
export interface PendingMessage {
  clientId: string;
  content: string;
  productId?: string;
  createdAt: string;
  state: 'sending' | 'failed';
  error?: string;
}

/** Unique enough per tab and moment: the server keeps one message per clientId and sender. */
export const newClientId = () =>
  `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`.slice(0, 64);

const RANK: Record<MessageStatus, number> = { sent: 0, delivered: 1, read: 2 };
/** Status only ever goes forward: a late "delivered" doesn't undo "read". */
export const laterStatus = (a: MessageStatus, b: MessageStatus) => (RANK[b] > RANK[a] ? b : a);

/** "10:42" for today, otherwise the date too. */
export const messageTime = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

/** The time in the conversation list: "10:42", "Yesterday", "Mon", "12 Dec". */
export const listTime = (iso: string, now = new Date()) => {
  const date = new Date(iso);
  const days = Math.floor((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return messageTime(iso);
  if (days === 1) return 'Yesterday';
  if (days < 7) return date.toLocaleDateString('en-GB', { weekday: 'short' });
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
};

const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** The line between days in a conversation: "Today", "Yesterday", "Monday, 14 December 2026". */
export const dayLabel = (iso: string, now = new Date()) => {
  const days = Math.round((startOfDay(now) - startOfDay(new Date(iso))) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return new Date(iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
};

export const sameDay = (a: string, b: string) => startOfDay(new Date(a)) === startOfDay(new Date(b));

/** The live state of the other person, over what the list said when it was loaded. */
export const withPresence = (person: ChatPerson, presence: Record<string, Presence>): ChatPerson => {
  const live = presence[person.id];
  return live ? { ...person, online: live.online, lastSeenAt: live.online ? null : (live.lastSeenAt ?? person.lastSeenAt) } : person;
};

/** "Online", "Last seen 5 minutes ago", or nothing when unknown. */
export const presenceText = (person: ChatPerson) => {
  if (person.online) return 'Online';
  if (person.lastSeenAt) return `Last seen ${timeAgo(person.lastSeenAt)}`;
  return '';
};

/** Newest first, as the list shows them. */
export const byLatest = (a: Conversation, b: Conversation) =>
  (b.lastMessage?.at ?? b.createdAt).localeCompare(a.lastMessage?.at ?? a.createdAt);

/** Adds or replaces messages by id, oldest first. */
export const mergeMessages = (list: ChatMessage[], more: ChatMessage[]) => {
  const byId = new Map(list.map((m) => [m.id, m]));
  for (const m of more) {
    const known = byId.get(m.id);
    byId.set(m.id, known ? { ...m, status: laterStatus(known.status, m.status) } : m);
  }
  return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
};
