import type { PriceAnomalyListResponse, PriceAnomalyQuery, PriceRiskLevel, PriceReviewStatus } from '@shopsphere/shared';
import { AlertCircle, Eye, Search, TrendingUpDown, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { priceAnomalyApi } from '../../api/priceAnomalyApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import Pager from '../../components/common/Pager.tsx';
import PriceAnomalyReview from '../../components/priceAnomaly/PriceAnomalyReview.tsx';
import { Deviation, REVIEW_LABELS, RISK_LABELS, ReviewBadge, RiskBadge, money, when } from '../../components/priceAnomaly/priceAnomalyUi.tsx';
import { useCategories } from '../../context/CategoryContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';

// /admin/price-anomaly (docs/PRICE_ANOMALY.md): Price Anomaly Monitoring. Sellers' prices that look unusual compared
// with similar products, or that changed by an extreme amount, with filters, sorting and the review of each alert.

type StatusFilter = NonNullable<PriceAnomalyQuery['status']>;
const STATUSES: StatusFilter[] = ['open', 'pending', 'flagged', 'clarification_requested', 'approved', 'rejected', 'false_positive', 'resolved', 'all'];
const statusLabel = (s: StatusFilter) => (s === 'open' ? 'Open (needs attention)' : s === 'all' ? 'All' : REVIEW_LABELS[s as PriceReviewStatus]);
const LEVELS: PriceRiskLevel[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

export default function AdminPriceAnomalyPage() {
  const { categories } = useCategories();
  const [status, setStatus] = useState<StatusFilter>('open');
  const [riskLevel, setRiskLevel] = useState<PriceRiskLevel | ''>('');
  const [category, setCategory] = useState('');
  const [sellerInput, setSellerInput] = useState('');
  const [seller, setSeller] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState<NonNullable<PriceAnomalyQuery['sort']>>('risk');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PriceAnomalyListResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'Price anomalies | ShopSphere Admin';
  }, []);

  useEffect(() => {
    if (open) return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    priceAnomalyApi
      .list({ status, riskLevel: riskLevel || undefined, category: category || undefined, seller: seller || undefined, from: from || undefined, to: to || undefined, sort, page, limit: 20 }, controller.signal)
      .then(setData)
      .catch((err) => {
        if (!controller.signal.aborted) setError(readApiError(err).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [status, riskLevel, category, seller, from, to, sort, page, version, open]);

  const changed = useCallback(() => setVersion((n) => n + 1), []);
  const reset = (fn: () => void) => {
    fn();
    setPage(1);
  };
  const onSeller = (e: FormEvent) => {
    e.preventDefault();
    reset(() => setSeller(sellerInput.trim()));
  };
  const filtered = Boolean(riskLevel || category || seller || from || to || status !== 'open');
  const stats = data?.stats;
  const topMax = Math.max(1, ...(stats?.topCategories.map((c) => c.count) ?? [1]));

  return (
    <AccountPanel
      title="Price Anomaly Monitoring"
      description="Seller prices that look unusual compared with similar products, or that changed by an extreme amount. A flag is a question about the price, not an accusation: review, then decide."
    >
      <div className="aia sa mod pa">
        {open ? (
          <PriceAnomalyReview key={open} alertId={open} onBack={() => setOpen(null)} onChanged={changed} />
        ) : (
          <>
            <div className="pa-stats" aria-label="Summary">
              {[
                { label: 'Total flagged', value: stats?.totalFlagged, tone: '' },
                { label: 'Pending price review', value: stats?.pendingReview, tone: stats?.pendingReview ? 'warn' : '' },
                { label: 'High risk (open)', value: stats?.highRisk, tone: stats?.highRisk ? 'serious' : '' },
                { label: 'Critical risk (open)', value: stats?.criticalRisk, tone: stats?.criticalRisk ? 'critical' : '' },
                { label: 'Flagged (medium)', value: stats?.flagged, tone: '' },
                { label: 'Approved after review', value: stats?.approved, tone: 'good' },
                { label: 'Rejected', value: stats?.rejected, tone: '' },
                { label: 'False positives', value: stats?.falsePositive, tone: '' },
              ].map((c) => (
                <div key={c.label} className={`pa-stat ${c.tone ? `is-${c.tone}` : ''}`}>
                  <span>{c.label}</span>
                  <strong>{c.value === undefined ? '—' : c.value.toLocaleString()}</strong>
                </div>
              ))}
            </div>

            {stats && stats.topCategories.length > 0 && (
              <div className="mod-card pa-top">
                <h4>Most frequently flagged categories</h4>
                <ul className="pa-bars">
                  {stats.topCategories.map((c) => (
                    <li key={c.category}>
                      <button type="button" className="mod-link" onClick={() => reset(() => setCategory(c.category))}>
                        {c.name}
                      </button>
                      <span className="pa-bars__track" aria-hidden="true">
                        <span style={{ width: `${(c.count / topMax) * 100}%` }} />
                      </span>
                      <strong>{c.count}</strong>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="pa-filters" role="group" aria-label="Filters">
              <label>
                <span>Status</span>
                <select value={status} onChange={(e) => reset(() => setStatus(e.target.value as StatusFilter))}>
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {statusLabel(s)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Risk level</span>
                <select value={riskLevel} onChange={(e) => reset(() => setRiskLevel(e.target.value as PriceRiskLevel | ''))}>
                  <option value="">Any</option>
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {RISK_LABELS[l]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Category</span>
                <select value={category} onChange={(e) => reset(() => setCategory(e.target.value))}>
                  <option value="">Any</option>
                  {categories.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {`${'— '.repeat(Math.max(0, (c.level ?? 1) - 1))}${c.name}`}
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
                  <option value="risk">Highest risk score</option>
                  <option value="deviation">Largest price deviation</option>
                  <option value="recent">Most recently flagged</option>
                </select>
              </label>
              <form className="seller-search pa-seller" role="search" onSubmit={onSeller}>
                <Search size={16} aria-hidden="true" />
                <input type="search" placeholder="Seller or shop" aria-label="Filter by seller" value={sellerInput} maxLength={80} onChange={(e) => setSellerInput(e.target.value)} />
                {seller && (
                  <button
                    type="button"
                    className="seller-search__clear"
                    aria-label="Clear seller filter"
                    onClick={() => {
                      setSellerInput('');
                      reset(() => setSeller(''));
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
            ) : data.items.length === 0 ? (
              <div className="mod-empty">
                <TrendingUpDown size={28} aria-hidden="true" />
                <strong>{filtered ? 'No price alerts match' : 'No prices waiting for review'}</strong>
                <p>{filtered ? 'Try other filters.' : 'When a seller lists an unusually low or high price, it appears here.'}</p>
              </div>
            ) : (
              <>
                <div className={`aia-scroll ${loading ? 'is-loading' : ''}`}>
                  <table className="aia-table mod-table pa-table">
                    <thead>
                      <tr>
                        <th scope="col">Product</th>
                        <th scope="col">Seller</th>
                        <th scope="col">Category</th>
                        <th scope="col">Listed</th>
                        <th scope="col">Median</th>
                        <th scope="col">Deviation</th>
                        <th scope="col">Risk</th>
                        <th scope="col">Reason</th>
                        <th scope="col">Status</th>
                        <th scope="col">Flagged</th>
                        <th scope="col">
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.items.map((a) => (
                        <tr key={a.id}>
                          <th scope="row">
                            <span className="mod-listing">
                              {a.image ? <img src={a.image} alt="" width={44} height={44} loading="lazy" /> : <span className="mod-listing__noimg" aria-hidden="true" />}
                              <span className="mod-listing__title" title={a.productTitle}>
                                {a.productTitle || 'Deleted product'}
                              </span>
                            </span>
                          </th>
                          <td>{a.sellerName}</td>
                          <td>{a.category}</td>
                          <td className="mod-nowrap">{money(a.listedPrice)}</td>
                          <td className="mod-nowrap">{money(a.referenceMedianPrice)}</td>
                          <td className="mod-nowrap">
                            <Deviation value={a.deviationPercentage ?? a.priceChangePercentage} />
                          </td>
                          <td>
                            <RiskBadge level={a.riskLevel} score={a.riskScore} />
                          </td>
                          <td className="pa-reason" title={a.reasons.join(' ')}>
                            {a.reasons[0] ?? '—'}
                          </td>
                          <td>
                            <ReviewBadge status={a.reviewStatus} />
                          </td>
                          <td className="mod-nowrap">{when(a.flaggedAt)}</td>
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
