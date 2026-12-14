import { Eye, MessageSquareText, Package, ShoppingBag, Star, Users, type LucideIcon } from 'lucide-react';
import type { StoreStats as Stats } from '../../types/store.ts';
import { formatCount } from '../../utils/dashboard.ts';
import Rating from '../product/Rating.jsx';

interface StoreStatsProps {
  /** Null while loading. */
  stats: Stats | null;
  error?: string;
  onRetry?: () => void;
}

function Card({ icon: Icon, label, value, stars }: { icon: LucideIcon; label: string; value: string | null; stars?: number }) {
  return (
    <div className="store-stat">
      <dt>
        <Icon size={16} aria-hidden="true" /> {label}
      </dt>
      <dd>
        {value ?? <span className="skeleton store-stat__loading" />}
        {stars ? <Rating value={stars} count={undefined} size={13} /> : null}
      </dd>
    </div>
  );
}

export default function StoreStats({ stats, error, onRetry }: StoreStatsProps) {
  if (error && !stats) {
    return (
      <p className="store-stats__error">
        Couldn’t load the store’s statistics.{' '}
        <button type="button" onClick={onRetry}>
          Try again
        </button>
      </p>
    );
  }
  const count = (key: Exclude<keyof Stats, 'rating'>) => (stats ? formatCount(stats[key]) : null);
  return (
    <dl className="store-stats" aria-label="Store statistics" aria-busy={!stats}>
      <Card icon={Package} label="Products" value={count('products')} />
      <Card icon={ShoppingBag} label="Items sold" value={count('sales')} />
      <Card
        icon={Star}
        label="Rating"
        value={stats && (stats.reviews ? `${stats.rating.toFixed(1)}/5` : 'Not rated')}
        stars={stats?.reviews ? stats.rating : undefined}
      />
      <Card icon={MessageSquareText} label="Reviews" value={count('reviews')} />
      <Card icon={Users} label="Followers" value={count('followers')} />
      <Card icon={Eye} label="Store views" value={count('views')} />
    </dl>
  );
}
