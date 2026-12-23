import type { CodRiskLevel, CodRiskListResponse, CodRiskQuery, CodRiskStatus } from '@shopsphere/shared';
import { AlertCircle, Eye, Search, ShieldAlert, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { codRiskApi } from '../../api/codRiskApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import CodRiskReview from '../../components/codRisk/CodRiskReview.tsx';
import { LEVEL_LABELS, LevelBadge, STATUS_LABELS, StatusBadge, when } from '../../components/codRisk/codRiskUi.tsx';
import Pager from '../../components/common/Pager.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatPrice } from '../../utils/format.js';

// /admin/cod-risk (docs/COD_RISK.md): COD Fraud & Risk Monitoring. Every cash on delivery order is scored from the
// customer's own history; high-risk orders wait for a phone code, critical ones for an admin. Summary cards, filters,
// sorting, and the review of each order. ?assessment=<id> opens one straight away (from an admin alert).

type StatusFilter = CodRiskStatus | 'open' | '';
const STATUSES: StatusFilter[] = ['', 'open', 'PENDING_REVIEW', 'VERIFICATION_REQUIRED', 'APPROVED', 'REJECTED', 'FALSE_POSITIVE'];
const statusLabel = (s: StatusFilter) => (s === '' ? 'Any' : s === 'open' ? 'Open (needs attention)' : STATUS_LABELS[s]);
const LEVELS: CodRiskLevel[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

export default function AdminCodRiskPage() {
  const [params, setParams] = useSearchParams();
  const [status, setStatus] = useState<StatusFilter>('');
  const [level, setLevel] = useState<CodRiskLevel | ''>('');
  const [minScore, setMinScore] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState<NonNullable<CodRiskQuery['sort']>>('newest');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CodRiskListResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const open = params.get('assessment');
  const setOpen = (id: string | null) => setParams(id ? { assessment: id } : {}, { replace: !id });

  useEffect(() => {
    document.title = 'COD risk | ShopSphere Admin';
  }, []);

  useEffect(() => {
    if (open) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    codRiskApi
      .list(
        {
          status: status || undefined,
          level: level || undefined,
          minScore: minScore ? Number(minScore) : undefined,
          search: search || undefined,
          from: from || undefined,
          to: to || undefined,
          sort,
          page,
          limit: 20,
        },
        controller.signal,
      )
      .then(setData)
      .catch((err) => {
        if (!controller.signal.aborted) setError(readApiError(err).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [status, level, minScore, search, from, to, sort, page, version, open]);

  const changed = useCallback(() => setVersion((n) => n + 1), []);
  const reset = (fn: () => void) => {
    fn();
    setPage(1);
  };
  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    reset(() => setSearch(searchInput.trim()));
  };
  const filtered = Boolean(status || level || minScore || search || from || to);
  const s = data?.summary;

  return (
    <AccountPanel
      title="COD Fraud & Risk Monitoring"
      description="Cash on delivery orders scored from each customer’s own history: cancellations, unreachable phones, failed deliveries and ordering patterns. A score is a reason to look closer, never proof: review, then decide."
    >
      <div className="aia sa mod pa cod">
        {open ? (
          <CodRiskReview key={open} assessmentId={open} onBack={() => setOpen(null)} onChanged={changed} />
        ) : (
          <>
            <div className="pa-stats" aria-label="Summary">
              {[
                { label: 'COD orders assessed', value: s?.totalAssessed, tone: '', filter: () =>
                    reset(() => {
                      setStatus('');
                      setLevel('');
                    }),
                },
                { label: 'High risk', value: s?.highRisk, tone: s?.highRisk ? 'serious' : '', filter: () => reset(() => setLevel('HIGH')) },
                { label: 'Critical risk', value: s?.critical, tone: s?.critical ? 'critical' : '', filter: () => reset(() => setLevel('CRITICAL')) },
                { label: 'Pending review', value: s?.pendingReview, tone: s?.pendingReview ? 'warn' : '', filter: () => reset(() => setStatus('PENDING_REVIEW')) },
                { label: 'Verification required', value: s?.verificationRequired, tone: '', filter: () => reset(() => setStatus('VERIFICATION_REQUIRED')) },
                { label: 'Failed phone verification', value: s?.failedVerification, tone: s?.failedVerification ? 'warn' : '', filter: null },
                { label: 'False positives', value: s?.falsePositives, tone: 'good', filter: () => reset(() => setStatus('FALSE_POSITIVE')) },
                { label: 'Rejected', value: s?.rejected, tone: '', filter: () => reset(() => setStatus('REJECTED')) },
              ].map((c) =>
                c.filter ? (
                  <button key={c.label} type="button" className={`pa-stat cod-stat ${c.tone ? `is-${c.tone}` : ''}`} onClick={c.filter} title={`Show: ${c.label.toLowerCase()}`}>
                    <span>{c.label}</span>
                    <strong>{c.value === undefined ? '—' : c.value.toLocaleString()}</strong>
                  </button>
                ) : (
                  <div key={c.label} className={`pa-stat ${c.tone ? `is-${c.tone}` : ''}`}>
                    <span>{c.label}</span>
                    <strong>{c.value === undefined ? '—' : c.value.toLocaleString()}</strong>
                  </div>
                ),
              )}
            </div>

            <div className="pa-filters" role="group" aria-label="Filters">
              <label>
                <span>Status</span>
                <select value={status} onChange={(e) => reset(() => setStatus(e.target.value as StatusFilter))}>
                  {STATUSES.map((st) => (
                    <option key={st || 'any'} value={st}>
                      {statusLabel(st)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Risk level</span>
                <select value={level} onChange={(e) => reset(() => setLevel(e.target.value as CodRiskLevel | ''))}>
                  <option value="">Any</option>
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {LEVEL_LABELS[l]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Min. score</span>
                <select value={minScore} onChange={(e) => reset(() => setMinScore(e.target.value))}>
                  <option value="">Any</option>
                  {[25, 50, 75].map((n) => (
                    <option key={n} value={n}>
                      {n}+
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>From</span>
                <input type="date" value={from} max={to || undefined} onChange={(e) => reset(() => setFrom(e.target.value))} />
              </label>
              <label>
                <span>To</span>
                <input type="date" value={to} min={from || undefined} onChange={(e) => reset(() => setTo(e.target.value))} />
              </label>
              <label>
                <span>Sort by</span>
                <select value={sort} onChange={(e) => reset(() => setSort(e.target.value as typeof sort))}>
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="score_desc">Highest score</option>
                  <option value="score_asc">Lowest score</option>
                </select>
              </label>
              <form className="seller-search pa-seller" role="search" onSubmit={onSearch}>
                <Search size={16} aria-hidden="true" />
                <input type="search" placeholder="Order no., customer or email" aria-label="Search orders" value={searchInput} maxLength={80} onChange={(e) => setSearchInput(e.target.value)} />
                {search && (
                  <button
                    type="button"
                    className="seller-search__clear"
                    aria-label="Clear search"
                    onClick={() => {
                      setSearchInput('');
                      reset(() => setSearch(''));
                    }}
                  >
                    <X size={15} />
                  </button>
                )}
              </form>
            </div>

            {error ? (
              <div className="hlp-admin-error" role="alert">
                <AlertCircle size={18} aria-hidden="true" />
                <span>{error}</span>
                <button type="button" className="btn btn--ghost btn--sm" onClick={changed}>
                  Try again
                </button>
              </div>
            ) : !data ? (
              <div className="sa-skeleton sa-skeleton--table" aria-hidden="true" />
            ) : data.assessments.length === 0 ? (
              <div className="mod-empty">
                <ShieldAlert size={28} aria-hidden="true" />
                <strong>{filtered ? 'No COD orders match' : 'No COD orders assessed yet'}</strong>
                <p>{filtered ? 'Try other filters.' : 'Every new cash on delivery order is scored when it is placed and appears here.'}</p>
              </div>
            ) : (
              <>
                <div className={`aia-scroll ${loading ? 'is-loading' : ''}`}>
                  <table className="aia-table mod-table cod-table">
                    <thead>
                      <tr>
                        <th scope="col">Order</th>
                        <th scope="col">Customer</th>
                        <th scope="col">Total</th>
                        <th scope="col">Risk</th>
                        <th scope="col">Main reason</th>
                        <th scope="col">Status</th>
                        <th scope="col">Order status</th>
                        <th scope="col">Placed</th>
                        <th scope="col">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.assessments.map((a) => (
                        <tr key={a.id}>
                          <th scope="row" className="mod-nowrap">
                            #{a.orderNumber}
                          </th>
                          <td>
                            <span className="cod-customer">
                              <strong>{a.customer?.name ?? 'Deleted account'}</strong>
                              {a.customer && <small>{a.customer.email}</small>}
                            </span>
                          </td>
                          <td className="mod-nowrap">{formatPrice(a.orderTotal)}</td>
                          <td>
                            <LevelBadge level={a.riskLevel} score={a.riskScore} />
                          </td>
                          <td className="pa-reason" title={a.reasons.join(' · ')}>
                            {a.reasons[0] ?? '—'}
                          </td>
                          <td>
                            <StatusBadge status={a.riskStatus} />
                          </td>
                          <td className="mod-nowrap">{a.orderStatus}</td>
                          <td className="mod-nowrap">{when(a.createdAt)}</td>
                          <td>
                            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setOpen(a.id)}>
                              <Eye size={14} aria-hidden="true" /> Review
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {data.pages > 1 && <Pager page={data.page} pages={data.pages} disabled={loading} onPage={setPage} />}
              </>
            )}
          </>
        )}
      </div>
    </AccountPanel>
  );
}
