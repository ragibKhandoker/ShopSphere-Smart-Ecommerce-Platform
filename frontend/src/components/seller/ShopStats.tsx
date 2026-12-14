import { Eye, ShoppingBag, Star, Users } from 'lucide-react';
import { useState } from 'react';
import { sellerApi } from '../../api/sellerApi.ts';
import useApi from '../../hooks/useApi.js';
import { formatCount } from '../../utils/dashboard.ts';
import StatisticsCard from '../admin/StatisticsCard.tsx';

/** How the store is doing with customers. */
export default function ShopStats() {
  const [attempt, setAttempt] = useState(0);
  const { data, error } = useApi(() => sellerApi.shopStats(), [attempt]);
  const s = data?.stats;

  if (error) {
    return (
      <p className="store-stats__error">
        Couldn’t load your store’s statistics: {error}{' '}
        <button type="button" onClick={() => setAttempt((n) => n + 1)}>
          Try again
        </button>
      </p>
    );
  }
  return (
    <div className="dash-stats">
      <StatisticsCard
        loading={!s}
        title="Store views"
        icon={Eye}
        tone="info"
        value={s && formatCount(s.views)}
        hint={s && `${formatCount(s.viewsToday)} today · ${formatCount(s.views30Days)} in 30 days`}
      />
      <StatisticsCard
        loading={!s}
        title="Followers"
        icon={Users}
        tone="primary"
        value={s && formatCount(s.followers)}
        hint={s && `${formatCount(s.newFollowers30Days)} new in 30 days`}
      />
      <StatisticsCard
        loading={!s}
        title="Rating"
        icon={Star}
        tone="accent"
        value={s && (s.reviews ? `${s.rating.toFixed(1)}/5` : 'Not rated')}
        hint={s && (s.reviews ? `From ${formatCount(s.reviews)} review${s.reviews === 1 ? '' : 's'}` : 'No reviews yet')}
      />
      <StatisticsCard
        loading={!s}
        title="Items sold"
        icon={ShoppingBag}
        tone="success"
        value={s && formatCount(s.sales)}
        hint="Delivered and paid for"
      />
    </div>
  );
}
