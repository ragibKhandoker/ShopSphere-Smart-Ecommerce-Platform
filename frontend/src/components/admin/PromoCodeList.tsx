import { AlertCircle, BarChart3, Loader2, Pencil, Plus, Search, TicketPercent, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { promoCodeApi } from '../../api/promoCodeApi.ts';
import type { PromoCodeFilter, PromoCodePage } from '../../types/coupon.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { PROMO_STATE_LABELS, promoAmount, promoPeriod, promoUses } from '../../utils/coupon.ts';
import { formatPrice } from '../../utils/format.js';
import AccountPanel, { EmptyState } from '../account/AccountPanel.tsx';
import Pager from '../common/Pager.tsx';
import usePromoCodeActions from '../../hooks/usePromoCodeActions.tsx';

const FILTERS: PromoCodeFilter[] = ['all', 'active', 'scheduled', 'used_up', 'expired', 'disabled'];

// Every promo code, with how often it was used.
export default function PromoCodeList({ onChanged }: { onChanged: () => void }) {
  const [filter, setFilter] = useState<PromoCodeFilter>('all');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [data, setData] = useState<PromoCodePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const next = await promoCodeApi.list({ status: filter, search: query, page });
      setData(next);
      // The last code of the last page was deleted or changed its state.
      if (page > 1 && page > next.pages) setPage(Math.max(1, next.pages));
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [filter, query, page]);
  useEffect(() => {
    load();
  }, [load]);

  const { busy, toggle, askDelete, dialogs } = usePromoCodeActions(() => {
    load();
    onChanged();
  });
  const find = (text: string) => {
    setPage(1);
    setQuery(text.trim());
  };
  const add = (
    <Link to="/admin/coupons/new" className="btn btn--primary btn--sm">
      <Plus size={15} aria-hidden="true" /> Add promo code
    </Link>
  );

  return (
    <AccountPanel title="Promo codes" description="Codes that customers type in at checkout." action={add}>
      <div className="seller-toolbar">
        <div className="admin-filters" role="tablist" aria-label="Filter promo codes">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              className={filter === f ? 'is-active' : ''}
              onClick={() => {
                setFilter(f);
                setPage(1);
              }}
            >
              {f === 'all' ? 'All' : PROMO_STATE_LABELS[f]}
              <span>{data?.counts[f] ?? 0}</span>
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
          <input type="search" placeholder="Code or description" aria-label="Search promo codes" value={search} onChange={(e) => setSearch(e.target.value)} maxLength={80} />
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
          title="Couldn’t load promo codes"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading promo codes">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.promoCodes.length === 0 ? (
        <EmptyState icon={<TicketPercent size={26} />} title={query ? 'No matching promo codes' : 'No promo codes here'} action={!query && filter === 'all' ? add : undefined}>
          {query ? 'Try another code or word.' : filter === 'all' ? 'Make a code, share it with your customers, and see here how often it is used.' : 'Choose another filter to see the rest.'}
        </EmptyState>
      ) : (
        <>
          <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            <table className="admin-table cpn-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Discount</th>
                  <th>Valid</th>
                  <th>Used</th>
                  <th>Status</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {data.promoCodes.map((p) => (
                  <tr key={p.id}>
                    <td data-label="Code">
                      <div className="cpn-table__customer">
                        <Link to={`/admin/coupons/${p.id}`}>
                          <code>{p.code}</code>
                        </Link>
                        {p.description && <small title={p.description}>{p.description}</small>}
                      </div>
                    </td>
                    <td data-label="Discount">
                      <div>
                        <strong>{promoAmount(p)}</strong>
                        <small>
                          {[p.maxDiscount !== null && `max ${formatPrice(p.maxDiscount)}`, p.minPurchase > 0 && `min ${formatPrice(p.minPurchase)}`].filter(Boolean).join(', ') || 'No minimum'}
                        </small>
                      </div>
                    </td>
                    <td data-label="Valid" className="cpn-table__period">
                      {promoPeriod(p)}
                    </td>
                    <td data-label="Used">{promoUses(p)}</td>
                    <td data-label="Status">
                      <div className="cpn-table__status">
                        <span className={`cpn-state cpn-state--${p.state}`}>{PROMO_STATE_LABELS[p.state]}</span>
                        <button type="button" role="switch" aria-checked={p.enabled} aria-label={`${p.code} is switched on`} className="switch-btn" onClick={() => toggle(p)} disabled={Boolean(busy)}>
                          <span className="switch-btn__track">{busy === p.id && <Loader2 size={12} className="spin" />}</span>
                          {p.enabled ? 'On' : 'Off'}
                        </button>
                      </div>
                    </td>
                    <td className="admin-table__actions">
                      <Link to={`/admin/coupons/${p.id}`} className="btn btn--ghost btn--sm" aria-label={`Statistics of ${p.code}`} title="Statistics">
                        <BarChart3 size={14} aria-hidden="true" />
                      </Link>
                      <Link to={`/admin/coupons/${p.id}/edit`} className="btn btn--ghost btn--sm" aria-label={`Edit ${p.code}`} title="Edit">
                        <Pencil size={14} aria-hidden="true" />
                      </Link>
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm admin-table__cancel"
                        onClick={() => askDelete(p)}
                        disabled={p.usedCount > 0 || Boolean(busy)}
                        aria-label={`Delete ${p.code}`}
                        title={p.usedCount ? 'Already used, so it can’t be deleted. Switch it off instead.' : 'Delete'}
                      >
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} pages={data.pages} disabled={loading} onPage={setPage} />
        </>
      )}
      {dialogs}
    </AccountPanel>
  );
}
