import { AlertCircle, MessageCircleQuestionMark } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { cancellationApi } from '../../api/cancellationApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { AnswerInput, CancelRequestPage, CancelRequestQuery, CancelRequestRecord } from '../../types/cancellation.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { REASON_LABELS } from '../../utils/cancellation.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import { EmptyState } from '../account/AccountPanel.tsx';
import Pager from '../common/Pager.tsx';
import AnswerRequestDialog from '../orders/AnswerRequestDialog.tsx';
import FulfillmentBadge from '../orders/FulfillmentBadge.tsx';

const PAGE_SIZE = 10;
const FILTERS: { value: NonNullable<CancelRequestQuery['status']>; label: string }[] = [
  { value: 'open', label: 'Waiting' },
  { value: 'accepted', label: 'Accepted' },
  { value: 'declined', label: 'Declined' },
  { value: 'all', label: 'All' },
];

/** Customers who asked to cancel what is already being prepared. Sellers answer, or an admin does. `onAnswered`: the totals changed. */
export default function CancelRequestList({ onAnswered }: { onAnswered: () => void }) {
  const { notify } = useShop();
  const [status, setStatus] = useState<(typeof FILTERS)[number]['value']>('open');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CancelRequestPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<{ request: CancelRequestRecord; decision: AnswerInput['decision'] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await cancellationApi.requests({ status, page, limit: PAGE_SIZE }));
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [status, page]);
  useEffect(() => {
    load();
  }, [load]);

  const answer = async ({ request }: NonNullable<typeof open>, input: AnswerInput) => {
    setBusy(true);
    setErrors({});
    try {
      const { message } = await cancellationApi.answerRequest(request.order.id, { ...input, fulfillmentId: request.fulfillmentId });
      notify(`#${request.order.orderNumber}: ${message}`, { title: 'Request answered' });
      setOpen(null);
      load();
      onAnswered();
    } catch (err) {
      const { message, fields } = readApiError(err);
      if (Object.keys(fields).some((f) => f !== 'status')) return setErrors(fields);
      setOpen(null);
      notify(message, { title: 'Couldn’t answer the request', variant: 'error' });
      load();
    } finally {
      setBusy(false);
    }
  };

  const ask = (request: CancelRequestRecord, decision: AnswerInput['decision']) => {
    setErrors({});
    setOpen({ request, decision });
  };

  return (
    <>
      <div className="admin-filters" role="tablist" aria-label="Filter by answer">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            role="tab"
            aria-selected={status === f.value}
            className={status === f.value ? 'is-active' : ''}
            onClick={() => {
              setStatus(f.value);
              setPage(1);
            }}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load the requests"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="so-skeleton" aria-busy="true" aria-label="Loading requests">
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.requests.length === 0 ? (
        <EmptyState icon={<MessageCircleQuestionMark size={26} />} title={status === 'open' ? 'No requests are waiting' : 'No requests here'}>
          Customers ask here when a seller is already preparing their order.
        </EmptyState>
      ) : (
        <>
          <ul className={`cancel-history ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            {data.requests.map((r) => (
              <li key={`${r.order.id}-${r.fulfillmentId}`} className="cancel-entry">
                <div className="cancel-entry__order">
                  <Link to={`/my-orders/${r.order.id}`} className="admin-table__order">
                    #{r.order.orderNumber}
                  </Link>
                  <FulfillmentBadge status={r.partStatus} />
                  <span>
                    {r.customerName} · {r.shopName || 'ShopSphere'} · {formatDateTime(r.at)}
                  </span>
                </div>
                <p className="cancel-entry__items">{r.items.map((i) => `${i.quantity} × ${i.title}`).join(', ')}</p>
                <p className="cancel-entry__reason">
                  <strong>{REASON_LABELS[r.reason]}</strong>
                  {r.description && <span>{r.description}</span>}
                </p>
                {r.status === 'open' ? (
                  <footer>
                    <button type="button" className="btn btn--danger btn--sm" onClick={() => ask(r, 'accept')}>
                      Accept and cancel
                    </button>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => ask(r, 'decline')}>
                      Decline
                    </button>
                  </footer>
                ) : (
                  <footer>
                    <span>
                      <strong>{r.status === 'accepted' ? 'Accepted' : 'Declined'}</strong>
                      {r.answeredAt && ` on ${formatDateTime(r.answeredAt)}`}
                      {r.answer && `: ${r.answer}`}
                    </span>
                  </footer>
                )}
              </li>
            ))}
          </ul>
          <Pager page={page} pages={data.pages} disabled={loading} onPage={setPage} />
        </>
      )}

      <AnswerRequestDialog
        key={open ? `${open.request.order.id}-${open.request.fulfillmentId}-${open.decision}` : 'closed'}
        decision={open?.decision ?? null}
        orderNumber={open?.request.order.orderNumber ?? ''}
        errors={errors}
        busy={busy}
        onConfirm={(input) => open && answer(open, input)}
        onCancel={() => setOpen(null)}
      />
    </>
  );
}
