import { AlertCircle, BellOff, SearchX } from 'lucide-react';
import { EmptyState } from '../account/AccountPanel.tsx';

type NotificationEmptyStateProps =
  | { kind: 'error'; message: string; onRetry: () => void }
  | { kind: 'filtered'; hint: string; onClear: () => void }
  | { kind: 'empty' };

/** Nothing to show: it couldn't be loaded, the filters match nothing, or there are no notifications at all. */
export default function NotificationEmptyState(props: NotificationEmptyStateProps) {
  if (props.kind === 'error') {
    return (
      <EmptyState
        icon={<AlertCircle size={26} />}
        title="Couldn’t load your notifications"
        action={
          <button type="button" className="btn btn--ghost" onClick={props.onRetry}>
            Try again
          </button>
        }
      >
        {props.message}
      </EmptyState>
    );
  }
  if (props.kind === 'filtered') {
    return (
      <EmptyState
        icon={<SearchX size={26} />}
        title="No notifications found"
        action={
          <button type="button" className="btn btn--ghost" onClick={props.onClear}>
            Clear filters
          </button>
        }
      >
        {props.hint}
      </EmptyState>
    );
  }
  return (
    <EmptyState icon={<BellOff size={26} />} title="No notifications yet">
      Updates about your orders, payments, account and offers will appear here.
    </EmptyState>
  );
}
