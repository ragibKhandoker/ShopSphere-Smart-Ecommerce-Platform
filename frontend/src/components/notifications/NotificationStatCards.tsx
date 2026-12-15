import { Bell, BellDot, CalendarDays, MailOpen } from 'lucide-react';
import type { NotificationStats } from '../../types/notification.ts';
import { formatCount } from '../../utils/dashboard.ts';

const CARDS = [
  { field: 'total', title: 'Total', icon: Bell, tone: 'neutral' },
  { field: 'unread', title: 'Unread', icon: BellDot, tone: 'primary' },
  { field: 'read', title: 'Read', icon: MailOpen, tone: 'success' },
  { field: 'today', title: 'Today', icon: CalendarDays, tone: 'info' },
] as const;

export default function NotificationStatCards({ stats }: { stats: NotificationStats | null }) {
  return (
    <dl className="ntf-stats">
      {CARDS.map(({ field, title, icon: Icon, tone }) => (
        <div key={field}>
          <span className={`so-card__icon so-card__icon--${tone}`} aria-hidden="true">
            <Icon size={18} />
          </span>
          <dt>{title}</dt>
          <dd>{stats ? formatCount(stats[field]) : <span className="skeleton" aria-hidden="true" />}</dd>
        </div>
      ))}
    </dl>
  );
}
