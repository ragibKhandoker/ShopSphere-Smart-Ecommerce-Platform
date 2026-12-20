import { AlertCircle, Ban, Check, Clock3, Flag, RefreshCw, Search, Send, ShoppingBag, TicketPercent, UserCheck, UsersRound, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { referralApi } from '../../api/referralApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import ReferralReviewDialog, { type ReferralReview } from '../../components/admin/ReferralReviewDialog.tsx';
import ReferralSettingsForm from '../../components/admin/ReferralSettingsForm.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import Pager from '../../components/common/Pager.tsx';
import ReferralStatusBadge from '../../components/referral/ReferralStatusBadge.tsx';
import type { AdminReferral, AdminReferralFilter, AdminReferralPage, AdminReferralStats } from '../../types/referral.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { COUPON_STATE_LABELS } from '../../utils/coupon.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDate } from '../../utils/orderStatus.ts';
import { FLAG_HINTS, FLAG_LABELS, REFERRAL_FILTERS } from '../../utils/referral.ts';

const [ALL, ...STATUSES] = REFERRAL_FILTERS;
const FILTERS: [AdminReferralFilter, string][] = [ALL, ['suspicious', 'Suspicious'], ...STATUSES];

// /admin/referrals (docs/REFERRALS.md): the totals, every referral, what looks suspicious, and the rules.
export default function AdminReferralsPage() {
  const [filter, setFilter] = useState<AdminReferralFilter>('all');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<AdminReferralPage | null>(null);
  const [stats, setStats] = useState<AdminReferralStats | null>(null);
  const [statsError, setStatsError] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [review, setReview] = useState<ReferralReview | null>(null);

  useEffect(() => {
    document.title = 'Referrals | ShopSphere admin';
  }, []);

  const loadStats = useCallback(() => {
    setStatsError('');
    referralApi
      .stats()
      .then((res) => setStats(res.stats))
      .catch((err) => setStatsError(readApiError(err).message));
  }, []);
  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await referralApi.all({ status: filter, search: query, page }));
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [filter, query, page]);

  useEffect(loadStats, [loadStats]);
  useEffect(() => {
    load();
  }, [load]);
  const refresh = () => {
    loadStats();
    load();
  };

  const show = (next: AdminReferralFilter) => {
    setFilter(next);
    setPage(1);
  };
  const find = (text: string) => {
    setPage(1);
    setQuery(text.trim());
  };

  return (
    <div className="acc-stack">
      {statsError && !stats ? (
        <p className="form-alert form-alert--tight" role="alert">
          <AlertCircle size={18} /> {statsError}
          <button type="button" className="acc-link" onClick={loadStats}>
            Try again
          </button>
        </p>
      ) : (
        <section aria-label="Referral totals" className="dash-stats ref-stats">
          <StatisticsCard title="Invitations sent" value={stats?.invitationsSent} icon={Send} loading={!stats} />
          <StatisticsCard title="Friends joined" value={stats?.registered} icon={UserCheck} tone="info" loading={!stats} />
          <StatisticsCard title="Successful" value={stats?.successful} icon={ShoppingBag} tone="success" loading={!stats} />
          <StatisticsCard title="Pending" value={stats?.pending} icon={Clock3} tone="warning" loading={!stats} />
          <StatisticsCard
            title="Rewards issued"
            value={stats?.rewardsIssued}
            icon={TicketPercent}
            tone="accent"
            hint={stats && `${stats.rewardsUsed} used, ${formatPrice(stats.discountGiven)} off in total`}
            loading={!stats}
          />
          <StatisticsCard title="To review" value={stats?.suspicious} icon={Flag} tone={stats?.suspicious ? 'danger' : 'primary'} hint="Possibly suspicious" loading={!stats} />
        </section>
      )}

      <AccountPanel
        title="Referrals"
        description="Who invited whom, and what became of it."
        action={
          <button type="button" className="btn btn--ghost btn--sm" onClick={refresh} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'spin' : ''} aria-hidden="true" /> Refresh
          </button>
        }
      >
        <div className="seller-toolbar">
          <div className="admin-filters" role="tablist" aria-label="Filter referrals">
            {FILTERS.map(([value, label]) => (
              <button key={value} type="button" role="tab" aria-selected={filter === value} className={filter === value ? 'is-active' : ''} onClick={() => show(value)}>
                {label}
                <span>{data?.counts[value] ?? 0}</span>
              </button>
            ))}
          </div>
          <form
            className="seller-search"
            role="search"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              find(search);
            }}
          >
            <Search size={16} aria-hidden="true" />
            <input type="search" placeholder="Name, email or code" aria-label="Search referrals" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={80} />
            {query && (
              <button
                type="button"
                className="seller-search__clear"
                aria-label="Clear search"
                onClick={() => {
                  setSearch('');
                  find('');
                }}
              >
                <X size={15} />
              </button>
            )}
          </form>
        </div>

        {error ? (
          <EmptyState
            icon={<AlertCircle size={26} />}
            title="Couldn’t load the referrals"
            action={
              <button type="button" className="btn btn--ghost" onClick={load}>
                Try again
              </button>
            }
          >
            {error}
          </EmptyState>
        ) : !data ? (
          <div className="acc-skeleton-lines" aria-busy="true">
            <span className="skeleton" />
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        ) : data.referrals.length === 0 ? (
          <EmptyState icon={<UsersRound size={26} />} title={query ? 'No matching referrals' : filter === 'suspicious' ? 'Nothing to review' : 'No referrals here'}>
            {query ? 'Try another name, email or code.' : 'Referrals appear here when customers invite friends.'}
          </EmptyState>
        ) : (
          <>
            <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`}>
              <table className="admin-table ref-table ref-table--admin">
                <thead>
                  <tr>
                    <th>Referrer</th>
                    <th>Friend</th>
                    <th>Status</th>
                    <th>Order</th>
                    <th>Coupons</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.referrals.map((r) => (
                    <Row key={r.id} referral={r} onReview={(action) => setReview({ referral: r, action })} />
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={data.page} pages={data.pages} disabled={loading} onPage={setPage} />
          </>
        )}
      </AccountPanel>

      <ReferralSettingsForm />
      <ReferralReviewDialog review={review} onClose={() => setReview(null)} onDone={refresh} />
    </div>
  );
}

const ENDED = ['expired', 'cancelled'];

function Row({ referral: r, onReview }: { referral: AdminReferral; onReview: (action: ReferralReview['action']) => void }) {
  const when = r.completedAt ? `Completed ${formatDate(r.completedAt)}` : r.registeredAt ? `Joined ${formatDate(r.registeredAt)}` : r.invitedAt ? `Invited ${formatDate(r.invitedAt)}` : '';
  const name = r.email ?? r.friend?.name ?? 'a deleted account';
  return (
    <tr>
      <td data-label="Referrer">
        <div className="ref-person">
          {r.referrer ? (
            <Link to={`/admin/users/${r.referrer.id}`} className="admin-table__name">
              {r.referrer.name}
            </Link>
          ) : (
            <span className="admin-table__name">Deleted account</span>
          )}
          <small>{r.referrer?.email}</small>
          <small>
            <code>{r.code}</code>
          </small>
        </div>
      </td>
      <td data-label="Friend">
        <div className="ref-person">
          {r.friend ? (
            <Link to={`/admin/users/${r.friend.id}`} className="admin-table__name">
              {r.friend.name}
            </Link>
          ) : (
            <span className="admin-table__name">{r.registeredAt ? 'Deleted account' : 'Not joined yet'}</span>
          )}
          <small>{r.email}</small>
          <small>{r.source === 'email' ? 'Invited by email' : 'Through the link'}</small>
        </div>
      </td>
      <td data-label="Status">
        <div>
          <ReferralStatusBadge status={r.status} />
          <small>{when}</small>
          {r.note && <small>{r.note}</small>}
          {r.flags.length > 0 && (
            <span className={`ref-flags ${r.suspicious ? '' : 'is-reviewed'}`}>
              {r.flags.map((f) => (
                <span key={f} title={FLAG_HINTS[f]}>
                  <Flag size={11} aria-hidden="true" /> {FLAG_LABELS[f]}
                </span>
              ))}
            </span>
          )}
        </div>
      </td>
      <td data-label="Order">
        {r.order ? (
          <Link to={`/admin/orders?order=${r.order.id}`} className="admin-table__order">
            #{r.order.orderNumber}
          </Link>
        ) : (
          '—'
        )}
      </td>
      <td data-label="Coupons">
        {r.referrerCoupon || r.friendCoupon ? (
          <div className="ref-coupons">
            {([['Referrer', r.referrerCoupon], ['Friend', r.friendCoupon]] as const).map(
              ([who, c]) =>
                c && (
                  <small key={who} title={c.code}>
                    {who}: <span className={`cpn-state cpn-state--${c.state}`}>{COUPON_STATE_LABELS[c.state]}</span>
                  </small>
                ),
            )}
          </div>
        ) : (
          '—'
        )}
      </td>
      <td data-label="Actions">
        <div className="ref-actions">
          {r.suspicious && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => onReview('approve')} aria-label={`Mark the referral of ${name} as reviewed`}>
              <Check size={15} aria-hidden="true" /> OK
            </button>
          )}
          {!ENDED.includes(r.status) && (
            <button type="button" className="btn btn--ghost btn--sm ref-actions__cancel" onClick={() => onReview('cancel')} aria-label={`Cancel the referral of ${name}`}>
              <Ban size={15} aria-hidden="true" /> Cancel
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}
