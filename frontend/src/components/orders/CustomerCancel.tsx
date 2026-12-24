import { CircleX, MessageCircleQuestionMark } from 'lucide-react';
import { useState } from 'react';
import { ordersApi } from '../../api/ordersApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { CustomerCancelReason } from '../../types/cancellation.ts';
import type { Fulfillment, Order } from '../../types/order.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { customerLines, REASON_LABELS, REASONS } from '../../utils/cancellation.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import CancelItemsDialog from './CancelItemsDialog.tsx';
import ReasonFields from './ReasonFields.tsx';

type Errors = Record<string, string | undefined>;

interface AskDialogProps {
  part: Fulfillment | null;
  errors: Errors;
  busy: boolean;
  onConfirm: (reason: CustomerCancelReason, description: string) => void;
  onCancel: () => void;
}

/** The seller is already preparing it, so they decide. */
function AskDialog({ part, errors, busy, onConfirm, onCancel }: AskDialogProps) {
  const [reason, setReason] = useState<CustomerCancelReason | ''>('');
  const [description, setDescription] = useState('');
  const explain = reason === 'other';
  return (
    <ConfirmDialog
      open={Boolean(part)}
      tone="primary"
      title="Ask to cancel?"
      message={`${part?.shopName || 'ShopSphere'} is already preparing your items, so they decide whether it can still be stopped. You can ask once, and we’ll email you the answer.`}
      confirmLabel="Send request"
      cancelLabel="Keep order"
      busy={busy}
      confirmDisabled={reason === '' || (explain && !description.trim())}
      onConfirm={() => reason && onConfirm(reason, description.trim())}
      onCancel={onCancel}
    >
      <div className="so-dialog">
        <ReasonFields
          reasons={REASONS.customer}
          reason={reason}
          description={description}
          explain={explain}
          hint="The seller sees this."
          errors={errors}
          disabled={busy}
          onReason={setReason}
          onDescription={setDescription}
        />
      </div>
    </ConfirmDialog>
  );
}

const REQUEST_TITLE = { open: 'You asked to cancel this', accepted: 'Your cancellation request was accepted', declined: 'Your cancellation request was declined' } as const;

function Request({ part, named }: { part: Fulfillment; named: boolean }) {
  const request = part.cancelRequest;
  if (!request) return null;
  return (
    <div className={`cancel-request cancel-request--${request.status}`}>
      <MessageCircleQuestionMark size={20} aria-hidden="true" />
      <div>
        <strong>
          {REQUEST_TITLE[request.status]}
          {named && ` (${part.shopName || 'ShopSphere'})`}
        </strong>
        <span>
          {formatDateTime(request.answeredAt ?? request.at)} · {REASON_LABELS[request.reason]}
        </span>
        {request.status === 'open' && <span>The seller will answer soon. Until then your order isn’t sent.</span>}
        {request.answer && <q>{request.answer}</q>}
      </div>
    </div>
  );
}

interface CustomerCancelProps {
  order: Order;
  /** Opens the dialog right away: the customer came from "Cancel order" in the list. */
  startOpen: boolean;
  onSaved: (order: Order) => void;
  /** Someone else changed the order in the meantime. */
  onStale: () => void;
}

/** What a customer can still do about their order: cancel it or some of its items, or ask the seller to. */
export default function CustomerCancel({ order, startOpen, onSaved, onStale }: CustomerCancelProps) {
  const { notify } = useShop();
  const lines = customerLines(order);
  const [open, setOpen] = useState<{ kind: 'cancel' | 'ask'; part?: Fulfillment; id: number } | null>(
    startOpen && lines.length ? { kind: 'cancel', id: 1 } : null,
  );
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Errors>({});

  const start = (kind: 'cancel' | 'ask', part?: Fulfillment) => {
    setErrors({});
    setOpen((last) => ({ kind, part, id: (last?.id ?? 0) + 1 }));
  };
  const close = () => setOpen(null);

  const save = async (call: () => ReturnType<typeof ordersApi.cancel>, title: string) => {
    setBusy(true);
    setErrors({});
    try {
      const res = await call();
      close();
      notify(`${res.message}. We’ve emailed you the details.`, { title });
      onSaved(res.order);
    } catch (err) {
      const { message, fields } = readApiError(err);
      if (Object.keys(fields).some((f) => f !== 'status')) return setErrors(fields);
      close();
      notify(message, { title: 'Couldn’t cancel', variant: 'error' });
      onStale();
    } finally {
      setBusy(false);
    }
  };

  const parts = order.fulfillments;
  const several = parts.length > 1;
  const askable = parts.filter((f) => f.customerCancel === 'request');
  const closed = !lines.length && !askable.length && order.status !== 'cancelled' && parts.some((f) => f.status !== 'cancelled' && f.status !== 'delivered' && !f.cancelRequest);

  return (
    <>
      {parts.map((f) => (
        <Request key={f.id} part={f} named={several} />
      ))}
      {(lines.length > 0 || askable.length > 0) && (
        <div className="cancel-actions">
          {lines.length > 0 && (
            <button type="button" className="btn btn--ghost btn--sm admin-table__cancel" onClick={() => start('cancel')}>
              <CircleX size={16} aria-hidden="true" /> {several || lines.length > 1 ? 'Cancel order or items' : 'Cancel order'}
            </button>
          )}
          {askable.map((f) => (
            <button key={f.id} type="button" className="btn btn--ghost btn--sm" onClick={() => start('ask', f)}>
              <MessageCircleQuestionMark size={16} aria-hidden="true" /> Ask {several ? f.shopName || 'ShopSphere' : 'the seller'} to cancel
            </button>
          ))}
          <small>
            {lines.length > 0 ? 'Free of charge, until the seller starts preparing it.' : 'Your order is already being prepared, so the seller decides.'}
          </small>
        </div>
      )}
      {closed && <p className="cancel-closed">This order is on its way and can’t be cancelled any more.</p>}

      <CancelItemsDialog
        key={`cancel-${open?.id ?? 0}`}
        role="customer"
        open={open?.kind === 'cancel'}
        orderNumber={order.orderNumber}
        lines={lines}
        paid={order.paymentStatus === 'paid'}
        errors={errors}
        busy={busy}
        onConfirm={(input) => save(() => ordersApi.cancel(order.id, input), 'Cancelled')}
        onCancel={close}
      />
      <AskDialog
        key={`ask-${open?.id ?? 0}`}
        part={open?.kind === 'ask' ? (open.part ?? null) : null}
        errors={errors}
        busy={busy}
        onConfirm={(reason, description) =>
          open?.part && save(() => ordersApi.askToCancel(order.id, { fulfillmentId: open.part!.id, reason, ...(description && { description }) }), 'Request sent')
        }
        onCancel={close}
      />
    </>
  );
}
