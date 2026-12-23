import type { ModerationQueueQuery, ModerationQueueResponse } from '@shopsphere/shared';
import { AlertCircle, Eye, Inbox, Search, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { moderationApi } from '../../api/moderationApi.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import Pager from '../common/Pager.tsx';
import { CategoryChips, ModerationStatusBadge, SeverityBadge, when } from './moderationUi.tsx';

// Admin > Listing moderation > Queue: the listings the system held back, newest first, with filters and search.

type FilterKey = 'attention' | 'all' | 'pending_review' | 'flagged' | 'rejected' | 'changes_requested' | 'suspended' | 'spam' | 'abuse' | 'banned' | 'high' | 'critical';

const FILTERS: { key: FilterKey; label: string; query: Partial<ModerationQueueQuery> }[] = [
  { key: 'attention', label: 'Needs attention', query: { status: 'attention' } },
  { key: 'all', label: 'All listings', query: { status: 'all' } },
  { key: 'pending_review', label: 'Pending review', query: { status: 'pending_review' } },
  { key: 'flagged', label: 'Flagged', query: { status: 'flagged' } },
  { key: 'rejected', label: 'Rejected', query: { status: 'rejected' } },
  { key: 'changes_requested', label: 'Awaiting seller', query: { status: 'changes_requested' } },
  { key: 'suspended', label: 'Suspended', query: { status: 'suspended' } },
  { key: 'spam', label: 'Spam', query: { status: 'all', category: 'spam' } },
  { key: 'abuse', label: 'Abuse', query: { status: 'all', category: 'abuse' } },
  { key: 'banned', label: 'Banned items', query: { status: 'all', category: 'banned' } },
  { key: 'high', label: 'High severity', query: { status: 'all', severity: 'high' } },
  { key: 'critical', label: 'Critical severity', query: { status: 'all', severity: 'critical' } },
];

const COUNTED: Partial<Record<FilterKey, keyof ModerationQueueResponse['counts']>> = {
  attention: 'attention',
  all: 'all',
  pending_review: 'pending_review',
  flagged: 'flagged',
  rejected: 'rejected',
  changes_requested: 'changes_requested',
  suspended: 'suspended',
};

export default function ModerationQueue({ onOpen, version }: { onOpen: (productId: string) => void; version: number }) {
  const [filter, setFilter] = useState<FilterKey>('attention');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ModerationQueueResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const f = FILTERS.find((x) => x.key === filter)!;
    moderationApi
      .queue({ ...f.query, search: query || undefined, page, limit: 20 }, controller.signal)
      .then((res) => setData(res))
      .catch((err) => {
        if (!controller.signal.aborted) setError(readApiError(err).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [filter, query, page, version, retry]);

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setQuery(search.trim());
  };

  return (
    <section className="mod-queue" aria-labelledby="mod-queue-title">
      <h3 id="mod-queue-title" className="sr-only">
        Moderation queue
      </h3>
      <div className="mod-toolbar">
        <form className="seller-search" role="search" onSubmit={onSearch}>
          <Search size={16} aria-hidden="true" />
          <input type="search" placeholder="Search by title, brand or SKU" aria-label="Search listings" value={search} maxLength={80} onChange={(e) => setSearch(e.target.value)} />
          {query && (
            <button
              type="button"
              className="seller-search__clear"
              aria-label="Clear search"
              onClick={() => {
                setSearch('');
                setQuery('');
                setPage(1);
              }}
            >
              <X size={15} />
            </button>
          )}
        </form>
      </div>
      <div className="admin-filters mod-filters" role="tablist" aria-label="Filter the queue">
        {FILTERS.map((f) => {
          const count = COUNTED[f.key] && data ? data.counts[COUNTED[f.key]!] : null;
          return (
            <button
              key={f.key}
              type="button"
              role="tab"
              aria-selected={filter === f.key}
              className={filter === f.key ? 'is-active' : ''}
              onClick={() => {
                setFilter(f.key);
                setPage(1);
              }}
            >
              {f.label}
              {count !== null && <span className="mod-count">{count}</span>}
            </button>
          );
        })}
      </div>

      {error ? (
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <div className="sa-skeleton sa-skeleton--table" aria-hidden="true" />
      ) : data.items.length === 0 ? (
        <div className="mod-empty">
          <Inbox size={28} aria-hidden="true" />
          <strong>{query || filter !== 'attention' ? 'No listings match' : 'Nothing waiting for review'}</strong>
          <p>{query || filter !== 'attention' ? 'Try another filter or search.' : 'Listings the system holds back appear here.'}</p>
        </div>
      ) : (
        <>
          <div className={`aia-scroll ${loading ? 'is-loading' : ''}`}>
            <table className="aia-table mod-table">
              <thead>
                <tr>
                  <th scope="col">Listing</th>
                  <th scope="col">Seller</th>
                  <th scope="col">Category</th>
                  <th scope="col">Status</th>
                  <th scope="col">Violations</th>
                  <th scope="col">Severity</th>
                  <th scope="col">Detected</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((item) => (
                  <tr key={item.productId}>
                    <th scope="row">
                      <span className="mod-listing">
                        {item.image ? <img src={item.image} alt="" width={44} height={44} loading="lazy" /> : <span className="mod-listing__noimg" aria-hidden="true" />}
                        <span className="mod-listing__title" title={item.title}>
                          {item.title}
                        </span>
                      </span>
                    </th>
                    <td>{item.seller ? item.seller.shopName || item.seller.name : <span className="mod-muted">ShopSphere</span>}</td>
                    <td>{item.category}</td>
                    <td>
                      <ModerationStatusBadge status={item.status} />
                      {item.decidedBy === 'admin' && <small className="mod-sub">by a moderator</small>}
                    </td>
                    <td>
                      <CategoryChips categories={item.categories} />
                    </td>
                    <td>
                      <SeverityBadge severity={item.severity} />
                    </td>
                    <td>{when(item.detectedAt)}</td>
                    <td>
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => onOpen(item.productId)}>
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
    </section>
  );
}
