import { AlertCircle, ArrowDownRight, ArrowUpRight, Boxes, Search, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import type { InventoryTransaction, InventoryTransactionPage, InventoryTransactionQuery } from '../../types/cancellation.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import { EmptyState } from '../account/AccountPanel.tsx';
import Pager from '../common/Pager.tsx';

const PAGE_SIZE = 20;
const TYPES: { value: NonNullable<InventoryTransactionQuery['type']>; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'STOCK_RESTORED', label: 'Put back' },
  { value: 'STOCK_DEDUCTED', label: 'Sold' },
];

interface StockMovementsProps {
  /** Must keep its identity between renders. */
  load: (query: InventoryTransactionQuery) => Promise<InventoryTransactionPage>;
  /** Where the order of a movement can be opened. */
  orderPath: (orderId: string) => string;
}

function Row({ t, orderPath }: { t: InventoryTransaction; orderPath: StockMovementsProps['orderPath'] }) {
  const back = t.type === 'STOCK_RESTORED';
  return (
    <tr>
      <td data-label="When">{formatDateTime(t.at)}</td>
      <td data-label="Product">
        <span className="admin-table__name">{t.title}</span>
      </td>
      <td data-label="Change">
        <span className={`stock-change ${back ? 'is-back' : ''}`}>
          {back ? <ArrowUpRight size={15} aria-hidden="true" /> : <ArrowDownRight size={15} aria-hidden="true" />}
          {back ? '+' : '−'}
          {t.quantity}
        </span>
      </td>
      <td data-label="Stock" className="stock-numbers">{t.previousStock === null || t.newStock === null ? '—' : `${t.previousStock} → ${t.newStock}`}</td>
      <td data-label="Why">
        <div>
          {t.reason === 'ORDER_RETURNED' ? 'Returned' : back ? 'Order cancelled' : 'Order placed'}
          <br />
          <Link to={orderPath(t.order)} className="admin-table__order">
            #{t.orderNumber}
          </Link>
        </div>
      </td>
    </tr>
  );
}

/** What orders took out of stock and cancellations put back, newest first. For sellers and admins. */
export default function StockMovements({ load, orderPath }: StockMovementsProps) {
  const [type, setType] = useState<(typeof TYPES)[number]['value']>('all');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<InventoryTransactionPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await load({ type, search, page, limit: PAGE_SIZE }));
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [load, type, search, page]);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const find = (value: string) => {
    setPage(1);
    setSearch(value.trim());
  };

  return (
    <>
      <div className="seller-toolbar">
        <div className="admin-filters" role="tablist" aria-label="Filter by change">
          {TYPES.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={type === t.value}
              className={type === t.value ? 'is-active' : ''}
              onClick={() => {
                setType(t.value);
                setPage(1);
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <form
          className="seller-search"
          role="search"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            find(text);
          }}
        >
          <Search size={17} aria-hidden="true" />
          <input value={text} maxLength={80} placeholder="Product or order number" aria-label="Search stock changes" onChange={(e) => setText(e.target.value)} />
          {text && (
            <button
              type="button"
              className="seller-search__clear"
              aria-label="Clear search"
              onClick={() => {
                setText('');
                find('');
              }}
            >
              <X size={16} />
            </button>
          )}
        </form>
      </div>

      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load the stock changes"
          action={
            <button type="button" className="btn btn--ghost" onClick={refresh}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="so-skeleton" aria-busy="true" aria-label="Loading stock changes">
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.transactions.length === 0 ? (
        <EmptyState icon={<Boxes size={26} />} title="No stock changes here">
          {search || type !== 'all' ? 'Nothing matches. Try another filter.' : 'Every order and every cancellation from now on is listed here.'}
        </EmptyState>
      ) : (
        <>
          <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            <table className="admin-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Product</th>
                  <th>Change</th>
                  <th>Stock</th>
                  <th>Why</th>
                </tr>
              </thead>
              <tbody>
                {data.transactions.map((t) => (
                  <Row key={t.id} t={t} orderPath={orderPath} />
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} pages={data.pages} disabled={loading} onPage={setPage} />
        </>
      )}
    </>
  );
}
