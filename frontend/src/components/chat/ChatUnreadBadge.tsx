import { useChat } from '../../context/ChatContext.tsx';

/** Conversations with unread messages, as a badge. Nothing when there are none. */
export default function ChatUnreadBadge({ className = 'badge' }: { className?: string }) {
  const { unread } = useChat();
  if (unread.conversations <= 0) return null;
  return (
    <span key={unread.messages} className={`${className} chat-pop`} aria-label={`${unread.conversations} unread conversations`}>
      {unread.conversations > 99 ? '99+' : unread.conversations}
    </span>
  );
}
