import { AlertCircle, ClipboardCheck, Search, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { cancellationApi } from '../../api/cancellationApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { CancellationPage, CancellationQuery, CancellationRecord, RefundInput } from '../../types/cancellation.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { NEXT_REFUND } from '../../utils/cancellation.ts';
import { EmptyState } from '../account/AccountPanel.tsx';
import Pager from '../common/Pager.tsx';
import { CancellationEntry } from '../orders/CancellationHistory.tsx';
import OrderStatusBadge from '../orders/OrderStatusBadge.tsx';
import RefundDialog from './RefundDialog.tsx';

const PAGE_SIZE = 10;
const BY: { value: NonNullable<CancellationQuery['by']>; label: string }[] = [
  { value: 'all', label: 'By anyone' },
  { value: 'customer', label: 'By customers' },
  { value: 'seller', label: 'By sellers' },
  { value: 'admin', label: 'By ShopSphere' },
];
const REFUNDS: { value: NonNullable<CancellationQuery['refund']>; label: string }[] = [
  { value: 'any', label: 'All refunds' },
  { value: 'pending', label: 'Pending' },
  { value: 'processing', label: 'Processing' },
  { value: 'failed', label: 'Failed' },
  { value: 'refunded', label: 'Refunded' },
];

interface CancellationListProps {
  /** Only what was paid for, with the refund in front. */
  refundsOnly: boolean;
  /** New totals for the tabs. */
  onTotals: (totals: Pick<CancellationPage, 'openRequests' | 'openRefunds'>) => void;
}

/** What was cancelled in all orders, and the refunds that belong to it. */
export default function CancellationList({ refundsOnly, onTotals }: CancellationListProps) {
  const { notify } = useShop();
  const [by, setBy] = useState<(typeof BY)[number]['value']>('all');
  const [refund, setRefund] = useState<(typeof REFUNDS)[number]['value']>('any');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CancellationPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<CancellationRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await cancellationApi.list({ search, page, limit: PAGE_SIZE, ...(refundsOnly ? { refund } : { by }) });
      setData(res);
      onTotals(res);
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [refundsOnly, by, refund, search, page, onTotals]);
  useEffect(() => {
    load();
  }, [load]);

  const find = (value: string) => {
    setPage(1);
    setSearch(value.trim());
  };

  const saveRefund = async (record: CancellationRecord, input: RefundInput) => {
    setBusy(true);
    setErrors({});
    try {
      const { message } = await cancellationApi.updateRefund(record.order.id, record.id, input);
      notify(`#${record.order.orderNumber}: ${message}.`, { title: 'Refund updated' });
      setOpen(null);
      load();
    } catch (err) {
      const { message, fields } = readApiError(err);
      if (Object.keys(fields).some((f) => f !== 'status')) return setErrors(fields);
      setOpen(null);
      notify(message, { title: 'Couldn’t update the refund', variant: 'info' });
      load();
    } finally {
      setBusy(false);
    }
  };

  const filtered = Boolean(search) || (refundsOnly ? refund !== 'any' : by !== 'all');

  return (
    <>
      <div className="cancel-toolbar">
        <form
          className="seller-search"
          role="search"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            find(text);
          }}
        >
          <Search size={17} aria-hidden="true" />
          <input value={text} maxLength={80} placeholder="Order number or product" aria-label="Search cancellations" onChange={(e) => setText(e.target.value)} />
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
        <label className="so-select">
          {refundsOnly ? 'Refund status' : 'Cancelled'}
          <select
            value={refundsOnly ? refund : by}
            onChange={(e) => {
              setPage(1);
              if (refundsOnly) setRefund(e.target.value as typeof refund);
              else setBy(e.target.value as typeof by);
            }}
          >
            {(refundsOnly ? REFUNDS : BY).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load the cancellations"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="so-skeleton" aria-busy="true" aria-label="Loading cancellations">
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.cancellations.length === 0 ? (
        <EmptyState icon={<ClipboardCheck size={26} />} title={refundsOnly ? 'No refunds here' : 'Nothing was cancelled'}>
          {filtered ? 'Nothing matches. Try another filter.' : refundsOnly ? 'When something that was paid for is cancelled, its refund waits here.' : 'Cancelled orders and items are listed here.'}
        </EmptyState>
      ) : (
        <>
          <ul className={`cancel-history ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            {data.cancellations.map((c) => (
              <CancellationEntry
                key={c.id}
                c={c}
                viewer="admin"
                intro={
                  <div className="cancel-entry__order">
                    <Link to={`/my-orders/${c.order.id}`} className="admin-table__order">
                      #{c.order.orderNumber}
                    </Link>
                    <OrderStatusBadge status={c.order.status} />
                    <span>
                      {c.customerName} · {c.shops.join(', ')}
                      {c.by !== 'customer' && c.byName && ` · cancelled by ${c.byName}`}
                    </span>
                  </div>
                }
                action={
                  c.refund &&
                  NEXT_REFUND[c.refund.status].length > 0 && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => {
                        setErrors({});
                        setOpen(c);
                      }}
                    >
                      Update refund
                    </button>
                  )
                }
              />
            ))}
          </ul>
          <Pager page={page} pages={data.pages} disabled={loading} onPage={setPage} />
        </>
      )}

      <RefundDialog key={open?.id ?? 'closed'} record={open} errors={errors} busy={busy} onConfirm={(input) => open && saveRefund(open, input)} onCancel={() => setOpen(null)} />
    </>
  );
}
