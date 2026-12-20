import { AlertCircle, TicketPercent } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { referralApi } from '../../api/referralApi.ts';
import type { Coupon } from '../../types/coupon.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import AccountPanel, { EmptyState } from '../account/AccountPanel.tsx';
import CouponCard from '../coupon/CouponCard.tsx';

const SHOWN = 2;

// The referral coupons that can be used now. All coupons, also the used ones, are under My coupons.
export default function ReferralRewards() {
  const [coupons, setCoupons] = useState<Coupon[] | null>(null);
  const [error, setError] = useState('');

  const load = () => {
    setError('');
    referralApi
      .rewards()
      .then((res) => setCoupons(res.coupons.filter((c) => c.state === 'active')))
      .catch((err) => setError(readApiError(err).message));
  };
  useEffect(load, []);

  return (
    <AccountPanel
      title="Your available rewards"
      description="Enter a code at checkout to get the discount."
      action={
        <Link to="/account/coupons" className="btn btn--ghost btn--sm">
          My coupons
        </Link>
      }
    >
      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your rewards"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !coupons ? (
        <div className="cpn-skeleton" aria-busy="true" aria-label="Loading your rewards">
          <span className="skeleton" />
        </div>
      ) : coupons.length === 0 ? (
        <EmptyState icon={<TicketPercent size={26} />} title="No rewards to use yet">
          You get a coupon for every friend who joins and completes a first qualifying purchase.
        </EmptyState>
      ) : (
        <div className="cpn-list">
          {coupons.slice(0, SHOWN).map((c) => (
            <CouponCard key={c.id} coupon={c} />
          ))}
          {coupons.length > SHOWN && (
            <Link to="/account/coupons" className="acc-link">
              See all {coupons.length} rewards
            </Link>
          )}
        </div>
      )}
    </AccountPanel>
  );
}
