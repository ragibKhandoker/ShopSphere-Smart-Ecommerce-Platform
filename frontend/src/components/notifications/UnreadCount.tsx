import { useNotifications } from '../../context/NotificationContext.tsx';

/** How many notifications are unread, as a badge. Nothing when there are none. Pops when a new one arrives. */
export default function UnreadCount({ className = 'badge' }: { className?: string }) {
  const { unread, arrivals } = useNotifications();
  if (unread <= 0) return null;
  // A new key plays the animation again.
  return (
    <span key={arrivals} className={arrivals ? `${className} ntf-pop` : className}>
      {unread > 99 ? '99+' : unread}
    </span>
  );
}
