import { AlertCircle, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { cancellationApi } from '../../api/cancellationApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { RefundInput } from '../../types/cancellation.ts';
import type { ReturnPage, ReturnQuery, ReturnRecord } from '../../types/returns.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { NEXT_REFUND } from '../../utils/cancellation.ts';
import { EmptyState } from '../account/AccountPanel.tsx';
import Pager from '../common/Pager.tsx';
import PaymentPill from '../orders/PaymentPill.tsx';
import ReturnActions from '../orders/ReturnActions.tsx';
import { ReturnEntry } from '../orders/ReturnHistory.tsx';
import RefundDialog from './RefundDialog.tsx';

const PAGE_SIZE = 10;
const STATUSES: { value: NonNullable<ReturnQuery['status']>; label: string }[] = [
  { value: 'all', label: 'All returns' },
  { value: 'requested', label: 'Waiting for an answer' },
  { value: 'approved', label: 'Approved, on the way back' },
  { value: 'completed', label: 'Returned' },
  { value: 'rejected', label: 'Rejected' },
];

/**
 * Returns of delivered items in all orders, newest first. ShopSphere answers for its own products (and can step in for
 * a shop), and records the refund of what came back.
 */
export default function ReturnList({ onOpen }: { onOpen: (open: number) => void }) {
  const { notify } = useShop();
  const [status, setStatus] = useState<(typeof STATUSES)[number]['value']>('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ReturnPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refunding, setRefunding] = useState<ReturnRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await cancellationApi.returns({ status, page, limit: PAGE_SIZE });
      setData(res);
      onOpen(res.open);
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [status, page, onOpen]);
  useEffect(() => {
    load();
  }, [load]);

  const saveRefund = async (record: ReturnRecord, input: RefundInput) => {
    setBusy(true);
    setErrors({});
    try {
      const { message } = await cancellationApi.updateReturnRefund(record.order.id, record.id, input);
      notify(`#${record.order.orderNumber}: ${message}.`, { title: 'Refund updated' });
      setRefunding(null);
      load();
    } catch (err) {
      const { message, fields } = readApiError(err);
      if (Object.keys(fields).some((f) => f !== 'status')) return setErrors(fields);
      setRefunding(null);
      notify(message, { title: 'Couldn’t update the refund', variant: 'error' });
      load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="cancel-toolbar cancel-toolbar--filters">
        <label className="so-select">
          Status
          <select
            value={status}
            onChange={(e) => {
              setPage(1);
              setStatus(e.target.value as typeof status);
            }}
          >
            {STATUSES.map((o) => (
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
          title="Couldn’t load the returns"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="so-skeleton" aria-busy="true" aria-label="Loading returns">
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.returns.length === 0 ? (
        <EmptyState icon={<Undo2 size={26} />} title="No returns here">
          {status !== 'all' ? 'Nothing matches. Try another status.' : 'When a customer asks to send delivered items back, it shows here.'}
        </EmptyState>
      ) : (
        <>
          <ul className={`cancel-history ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            {data.returns.map((r) => (
              <ReturnEntry
                key={r.id}
                r={r}
                viewer="admin"
                named
                intro={
                  <div className="cancel-entry__order">
                    <Link to={`/my-orders/${r.order.id}`} className="admin-table__order">
                      #{r.order.orderNumber}
                    </Link>
                    <PaymentPill status={r.order.paymentStatus} />
                    <span>
                      {r.customerName} · {r.shopName || 'ShopSphere'}
                    </span>
                  </div>
                }
                action={
                  <>
                    <ReturnActions
                      r={r}
                      answer={async (input) => {
                        const res = await cancellationApi.answerReturn(r.order.id, r.id, input);
                        notify(`#${r.order.orderNumber}: ${res.message}.`, { title: 'Return updated' });
                        load();
                      }}
                    />
                    {r.refund && NEXT_REFUND[r.refund.status].length > 0 && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => {
                          setErrors({});
                          setRefunding(r);
                        }}
                      >
                        Update refund
                      </button>
                    )}
                  </>
                }
              />
            ))}
          </ul>
          <Pager page={page} pages={data.pages} disabled={loading} onPage={setPage} />
        </>
      )}

      <RefundDialog key={refunding?.id ?? 'closed'} record={refunding} errors={errors} busy={busy} onConfirm={(input) => refunding && saveRefund(refunding, input)} onCancel={() => setRefunding(null)} />
    </>
  );
}
