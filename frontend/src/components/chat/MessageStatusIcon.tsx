import { AlertCircle, Check, CheckCheck, Clock } from 'lucide-react';
import type { MessageStatus } from '../../types/chat.ts';

const LABELS = { sending: 'Sending', failed: 'Not sent', sent: 'Sent', delivered: 'Delivered', read: 'Read' } as const;

/** Ticks under one's own messages: clock while sending, one tick sent, two delivered, two blue read. */
export default function MessageStatusIcon({ status, size = 15 }: { status: MessageStatus | 'sending' | 'failed'; size?: number }) {
  const Icon = status === 'sending' ? Clock : status === 'failed' ? AlertCircle : status === 'sent' ? Check : CheckCheck;
  return (
    <span className={`chat-status chat-status--${status}`} title={LABELS[status]}>
      <Icon size={size} aria-hidden="true" />
      <span className="sr-only">{LABELS[status]}</span>
    </span>
  );
}
