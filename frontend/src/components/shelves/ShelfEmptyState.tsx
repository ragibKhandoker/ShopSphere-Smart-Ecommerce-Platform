import { RefreshCw, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';

interface ShelfEmptyStateProps {
  icon: LucideIcon;
  title: string;
  text: string;
  /** A way on: e.g. to the shop. */
  link?: { to: string; label: string };
  /** For a shelf that couldn't be loaded. */
  onRetry?: () => void;
}

/** A shelf with nothing to show, or one that couldn't be loaded. */
export default function ShelfEmptyState({ icon: Icon, title, text, link, onRetry }: ShelfEmptyStateProps) {
  return (
    <div className={`shelf-empty ${onRetry ? 'is-error' : ''}`} role={onRetry ? 'alert' : undefined}>
      <span className="shelf-empty__icon" aria-hidden="true">
        <Icon size={22} />
      </span>
      <div>
        <strong>{title}</strong>
        <p>{text}</p>
      </div>
      {onRetry ? (
        <button type="button" className="btn btn--ghost btn--sm" onClick={onRetry}>
          <RefreshCw size={14} /> Try again
        </button>
      ) : (
        link && (
          <Link to={link.to} className="btn btn--ghost btn--sm">
            {link.label}
          </Link>
        )
      )}
    </div>
  );
}
