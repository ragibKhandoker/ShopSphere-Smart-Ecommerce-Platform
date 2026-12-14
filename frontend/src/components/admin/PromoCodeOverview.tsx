import { BadgePercent, ShoppingBag, TicketCheck, TicketPercent } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { promoCodeApi } from '../../api/promoCodeApi.ts';
import type { PromoCodeOverview as Overview } from '../../types/coupon.ts';
import { PROMO_STATE_LABELS } from '../../utils/coupon.ts';
import { formatPrice } from '../../utils/format.js';
import AccountPanel from '../account/AccountPanel.tsx';
import StatisticsCard from './StatisticsCard.tsx';

const count = (n = 0) => n.toLocaleString('en-IN');

/** All promo codes together. `version` goes up when a code was changed, to load the numbers again. */
export default function PromoCodeOverview({ version }: { version: number }) {
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    promoCodeApi
      .overview()
      .then((res) => {
        if (cancelled) return;
        setData(res.overview);
        setFailed(false);
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [version]);

  // The numbers are extra: without them the list below still works.
  if (failed && !data) return null;
  const loading = !data;
  return (
    <>
      <section className="dash-stats" aria-label="All promo codes together" aria-busy={loading}>
        <StatisticsCard title="Promo codes" value={count(data?.totalCodes)} icon={TicketPercent} hint="Made so far" loading={loading} />
        <StatisticsCard title="Active codes" value={count(data?.activeCodes)} icon={TicketCheck} tone="success" hint={`${count(data?.expiredCodes)} expired`} loading={loading} />
        <StatisticsCard title="Times used" value={count(data?.orders)} icon={ShoppingBag} tone="info" hint="Orders placed with a code" loading={loading} />
        <StatisticsCard title="Discount given" value={formatPrice(data?.totalDiscount ?? 0)} icon={BadgePercent} tone="accent" hint="Saved by customers" loading={loading} />
      </section>
      {data && data.topCodes.length > 0 && (
        <AccountPanel title="Most used codes" description="Orders that were cancelled as a whole don’t count.">
          <ol className="promo-top">
            {data.topCodes.map((c) => (
              <li key={c.id}>
                <Link to={`/admin/coupons/${c.id}`}>{c.code}</Link>
                <span className={`cpn-state cpn-state--${c.state}`}>{PROMO_STATE_LABELS[c.state]}</span>
                <span className="promo-top__numbers">
                  <strong>
                    {count(c.orders)} {c.orders === 1 ? 'order' : 'orders'}
                  </strong>
                  <small>{formatPrice(c.totalDiscount)} saved</small>
                </span>
              </li>
            ))}
          </ol>
        </AccountPanel>
      )}
    </>
  );
}
