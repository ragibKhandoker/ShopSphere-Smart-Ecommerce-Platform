import { AlertCircle, UsersRound } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { referralApi } from '../../api/referralApi.ts';
import type { ReferralEntry, ReferralFilter, ReferralHistoryPage } from '../../types/referral.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatDate } from '../../utils/orderStatus.ts';
import { PURCHASE_LABELS, REFERRAL_FILTERS, REWARD_LABELS } from '../../utils/referral.ts';
import AccountPanel, { EmptyState } from '../account/AccountPanel.tsx';
import Pager from '../common/Pager.tsx';
import ReferralStatusBadge from './ReferralStatusBadge.tsx';

const PURCHASE_TONE: Record<ReferralEntry['purchase'], string> = { none: 'off', ordered: 'wait', completed: 'good', cancelled: 'bad' };
const REWARD_TONE: Record<ReferralEntry['reward'], string> = { pending: 'wait', earned: 'good', used: 'good', revoked: 'bad', none: 'off' };

// Everyone the customer invited and how far they are. `version` changes when an invitation was sent.
export default function ReferralHistory({ version }: { version: number }) {
  const [filter, setFilter] = useState<ReferralFilter>('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ReferralHistoryPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await referralApi.history({ status: filter, page, limit: 10 }));
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [filter, page]);

  useEffect(() => {
    load();
  }, [load, version]);

  return (
    <AccountPanel
      title="Referral history"
      description="Your friends’ addresses are partly hidden to protect their privacy."
      action={
        <label className="ref-filter">
          <span className="sr-only">Show</span>
          <select
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value as ReferralFilter);
              setPage(1);
            }}
          >
            {REFERRAL_FILTERS.map(([value, label]) => (
              <option key={value} value={value}>
                {value === 'all' ? 'All referrals' : label}
              </option>
            ))}
          </select>
        </label>
      }
    >
      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your referrals"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading your referrals">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.referrals.length === 0 ? (
        <EmptyState icon={<UsersRound size={26} />} title={filter === 'all' ? 'No referrals yet' : 'Nothing here'}>
          {filter === 'all' ? 'Send your first invitation above. You can follow here how it goes.' : 'None of your referrals has this status.'}
        </EmptyState>
      ) : (
        <>
          <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`}>
            <table className="admin-table ref-table">
              <thead>
                <tr>
                  <th>Friend</th>
                  <th>Invited</th>
                  <th>Status</th>
                  <th>Purchase</th>
                  <th>Completed</th>
                  <th>Your reward</th>
                </tr>
              </thead>
              <tbody>
                {data.referrals.map((r) => (
                  <tr key={r.id}>
                    <td data-label="Friend">
                      <div>
                        <span className="admin-table__name">{r.friend ?? 'Deleted account'}</span>
                        <small>{r.source === 'email' ? 'Invited by email' : 'Joined through your link'}</small>
                      </div>
                    </td>
                    <td data-label="Invited">{r.invitedAt ? formatDate(r.invitedAt) : '—'}</td>
                    <td data-label="Status">
                      <div>
                        <ReferralStatusBadge status={r.status} />
                        {(r.note || r.registeredAt) && <small>{r.note ?? `Joined ${formatDate(r.registeredAt ?? '')}`}</small>}
                      </div>
                    </td>
                    <td data-label="Purchase">
                      <span className={`ref-dot ref-dot--${PURCHASE_TONE[r.purchase]}`}>{PURCHASE_LABELS[r.purchase]}</span>
                    </td>
                    <td data-label="Completed">{r.completedAt ? formatDate(r.completedAt) : '—'}</td>
                    <td data-label="Your reward">
                      <span className={`ref-dot ref-dot--${REWARD_TONE[r.reward]}`}>{REWARD_LABELS[r.reward]}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={data.page} pages={data.pages} disabled={loading} onPage={setPage} />
        </>
      )}
    </AccountPanel>
  );
}
