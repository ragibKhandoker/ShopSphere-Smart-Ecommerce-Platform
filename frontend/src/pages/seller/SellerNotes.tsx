import { AlertCircle, NotebookPen, Search, SearchX, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { sellerApi } from '../../api/sellerApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import Avatar from '../../components/account/Avatar.tsx';
import Pagination from '../../components/common/Pagination.tsx';
import FulfillmentBadge from '../../components/orders/FulfillmentBadge.tsx';
import OrderNote from '../../components/orders/OrderNote.tsx';
import type { SellerNoteFilter, SellerNotePage } from '../../types/seller.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

const TABS: [SellerNoteFilter, string][] = [
  ['all', 'All notes'],
  ['open', 'To be delivered'],
];

// /seller/notes: what customers wrote with their orders, in full. The filters are in the URL, so "back" from an
// order returns to them.
export default function SellerNotes() {
  const [params, setParams] = useSearchParams();
  const status: SellerNoteFilter = params.get('status') === 'open' ? 'open' : 'all';
  const search = params.get('search') ?? '';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);

  const [text, setText] = useState(search);
  const [data, setData] = useState<SellerNotePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const request = useRef(0);

  const load = useCallback(async () => {
    // Filters changed quickly: only the last answer counts.
    const mine = ++request.current;
    setLoading(true);
    setError('');
    try {
      const next = await sellerApi.orderNotes({ status, search, page, limit: 10 });
      if (mine === request.current) setData(next);
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [status, search, page]);
  useEffect(() => {
    document.title = 'Customer notes | Seller Center';
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => setText(search), [search]);

  const queryFor = (changes: { status?: SellerNoteFilter; search?: string; page?: number }) => {
    const next = { status, search, page: 1, ...changes };
    const q = new URLSearchParams();
    if (next.status !== 'all') q.set('status', next.status);
    if (next.search) q.set('search', next.search);
    if (next.page > 1) q.set('page', String(next.page));
    return q.toString();
  };
  const go = (changes: Parameters<typeof queryFor>[0]) => setParams(queryFor(changes), { preventScrollReset: true });

  return (
    <AccountPanel title="Customer notes" description="What customers asked for when they ordered your products. Newest first.">
      <div className="seller-toolbar">
        <div className="admin-filters" role="group" aria-label="Filter notes">
          {TABS.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={status === value} className={status === value ? 'is-active' : ''} onClick={() => go({ status: value })}>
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
            go({ search: text.trim() });
          }}
        >
          <Search size={16} aria-hidden="true" />
          <input type="search" placeholder="Order, customer or words" aria-label="Search notes" value={text} onChange={(e) => setText(e.target.value)} maxLength={80} />
          {search && (
            <button type="button" className="seller-search__clear" aria-label="Clear search" onClick={() => go({ search: '' })}>
              <X size={15} />
            </button>
          )}
        </form>
      </div>

      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load the notes"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="so-skeleton" aria-busy="true" aria-label="Loading notes">
          {[0, 1, 2].map((i) => (
            <span key={i} className="skeleton" />
          ))}
        </div>
      ) : data.notes.length === 0 ? (
        search || status !== 'all' || page > 1 ? (
          <EmptyState
            icon={<SearchX size={26} />}
            title="No notes here"
            action={
              <Link to="/seller/notes" className="btn btn--ghost">
                Show all notes
              </Link>
            }
          >
            {search ? 'Try another order number, name or word.' : 'No order with a note is waiting to be delivered.'}
          </EmptyState>
        ) : (
          <EmptyState icon={<NotebookPen size={26} />} title="No notes yet">
            When a customer leaves a note with an order, you can read it here.
          </EmptyState>
        )
      ) : (
        <>
          <ul className={`seller-notes ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            {data.notes.map((n) => (
              <li key={n.id}>
                <header>
                  <Avatar user={{ name: n.customerName, avatar: n.customerAvatar }} size={38} />
                  <div>
                    <strong>{n.customerName}</strong>
                    <small>
                      <Link to={`/seller/orders/${n.id}`}>#{n.orderNumber}</Link> · {formatDateTime(n.createdAt)}
                    </small>
                  </div>
                  <FulfillmentBadge status={n.status} />
                </header>
                <OrderNote note={n.note} />
                <footer>
                  <p>{n.items.map((i) => `${i.title} × ${i.quantity}`).join(', ')}</p>
                  <Link to={`/seller/orders/${n.id}`} className="btn btn--ghost btn--sm" aria-label={`View order ${n.orderNumber}`}>
                    View order
                  </Link>
                </footer>
              </li>
            ))}
          </ul>
          <Pagination page={data.page} pages={data.pages} hrefFor={(p) => `/seller/notes?${queryFor({ page: p })}`} />
        </>
      )}
    </AccountPanel>
  );
}
