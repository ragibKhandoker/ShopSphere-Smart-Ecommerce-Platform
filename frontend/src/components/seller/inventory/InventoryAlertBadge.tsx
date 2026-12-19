import { useEffect, useState } from 'react';
import { sellerApi } from '../../../api/sellerApi.ts';
import { useNotifications } from '../../../context/NotificationContext.tsx';

/** How many stock alerts the seller hasn't read, in the Seller Center menu. Follows the live notifications. */
export default function InventoryAlertBadge({ className = 'badge' }: { className?: string }) {
  const { version } = useNotifications();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    let cancelled = false;
    sellerApi
      .alertSummary()
      .then(({ summary }) => !cancelled && setUnread(summary.unread))
      .catch(() => {}); // the last count stays; the page itself says what is wrong
    return () => {
      cancelled = true;
    };
  }, [version]);

  if (unread <= 0) return null;
  return (
    <span className={className}>
      {unread > 99 ? '99+' : unread}
      <span className="sr-only"> unread</span>
    </span>
  );
}
