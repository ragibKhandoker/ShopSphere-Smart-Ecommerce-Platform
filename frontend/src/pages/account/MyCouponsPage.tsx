import { AlertCircle, TicketPercent } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { couponApi } from '../../api/couponApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import CouponCard from '../../components/coupon/CouponCard.tsx';
import type { Coupon } from '../../types/coupon.ts';
import { readApiError } from '../../utils/accountValidation.ts';

// /account/coupons: every coupon of the signed-in customer, with its code and conditions.
export default function MyCouponsPage() {
  const [coupons, setCoupons] = useState<Coupon[] | null>(null);
  const [error, setError] = useState('');

  const load = () => {
    setError('');
    couponApi
      .mine()
      .then((res) => setCoupons(res.coupons))
      .catch((err) => setError(readApiError(err).message));
  };

  useEffect(() => {
    document.title = 'My coupons | ShopSphere';
    load();
  }, []);

  return (
    <AccountPanel title="My coupons" description="Copy a code and enter it at checkout to get the discount.">
      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your coupons"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : coupons === null ? (
        <div className="cpn-skeleton" aria-busy="true" aria-label="Loading your coupons">
          <span className="skeleton" />
        </div>
      ) : coupons.length === 0 ? (
        <EmptyState
          icon={<TicketPercent size={26} />}
          title="No coupons yet"
          action={
            <Link to="/shop?deal=flash" className="btn btn--ghost">
              See today’s deals
            </Link>
          }
        >
          When you get a coupon, its code and conditions will be here.
        </EmptyState>
      ) : (
        <div className="cpn-list">
          {coupons.map((c) => (
            <CouponCard key={c.id} coupon={c} />
          ))}
        </div>
      )}
    </AccountPanel>
  );
}
