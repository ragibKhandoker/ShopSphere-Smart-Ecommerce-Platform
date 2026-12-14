import { PackageCheck, ShieldAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Cancellation, CancelRole, SellerCancellation } from '../../types/cancellation.ts';
import { REASON_LABELS } from '../../utils/cancellation.ts';
import { formatPrice } from '../../utils/format.js';
import { FULFILLMENT_LABELS, STATUS_LABELS, formatDateTime } from '../../utils/orderStatus.ts';
import AccountPanel from '../account/AccountPanel.tsx';
import ItemPhoto from './ItemPhoto.tsx';
import RefundPill from './RefundPill.tsx';

const WHO: Record<CancelRole, Record<CancelRole, string>> = {
  customer: { customer: 'you', seller: 'the seller', admin: 'ShopSphere' },
  seller: { customer: 'the customer', seller: 'your shop', admin: 'ShopSphere' },
  admin: { customer: 'the customer', seller: 'the seller', admin: 'ShopSphere' },
};

interface CancellationEntryProps {
  c: Cancellation | SellerCancellation;
  viewer: CancelRole;
  /** Above it, e.g. which order it is about. */
  intro?: ReactNode;
  /** What can be done about it. */
  action?: ReactNode;
}

/** One cancellation. */
export function CancellationEntry({ c, viewer, intro, action }: CancellationEntryProps) {
  const refund = 'refund' in c ? c.refund : null;
  const refundStatus = 'refund' in c ? (c.refund?.status ?? null) : c.refundStatus;
  return (
    <li className="cancel-entry">
      {intro}
      <header>
        <div>
          <strong>
            Cancelled by {WHO[viewer][c.by]}
            {c.requested && (viewer === 'customer' ? ', as you asked' : ', as the customer asked')}
          </strong>
          <time dateTime={c.at}>{formatDateTime(c.at)}</time>
        </div>
        <RefundPill status={refundStatus} />
      </header>
      <ul>
        {c.items.map((i) => (
          <li key={i.product}>
            <ItemPhoto image={i.image} size={40} />
            <span>{i.title}</span>
            <small>
              {i.quantity} × {formatPrice(i.price)}
              {viewer !== 'customer' && <em>was {FULFILLMENT_LABELS[i.previousStatus].toLowerCase()}</em>}
            </small>
          </li>
        ))}
      </ul>
      <p className="cancel-entry__reason">
        <strong>{REASON_LABELS[c.reason]}</strong>
        {c.description && <span>{c.description}</span>}
      </p>
      <footer>
        {refund && (
          <span>
            {refund.status === 'refunded' ? 'Sent back' : 'To be sent back'}: <strong>{formatPrice(refund.amount)}</strong>
            {refund.reference && ` (${refund.reference})`}
          </span>
        )}
        {(viewer !== 'customer' || c.stockRestoredAt) && (
          <span className={c.stockRestoredAt ? 'is-restored' : ''}>
            <PackageCheck size={14} aria-hidden="true" /> {c.stockRestoredAt ? 'Back in stock' : 'Being put back in stock'}
          </span>
        )}
        {'orderStatus' in c && c.orderStatus && viewer === 'admin' && (
          <span>
            Order: {STATUS_LABELS[c.orderStatus.from]} → {c.type === 'items' && c.orderStatus.to !== 'cancelled' ? `${STATUS_LABELS[c.orderStatus.to]} (partly cancelled)` : STATUS_LABELS[c.orderStatus.to]}
          </span>
        )}
        {c.override && viewer !== 'customer' && (
          <span className="is-override">
            <ShieldAlert size={14} aria-hidden="true" /> Exception by ShopSphere
          </span>
        )}
        {action}
      </footer>
    </li>
  );
}

/** Everything that was cancelled in an order, newest first. Nothing at all when nothing was. */
export default function CancellationHistory({ cancellations, viewer }: { cancellations: (Cancellation | SellerCancellation)[]; viewer: CancelRole }) {
  if (!cancellations.length) return null;
  return (
    <AccountPanel title="Cancellation history" description="What was cancelled, when and why.">
      <ul className="cancel-history">
        {[...cancellations].reverse().map((c) => (
          <CancellationEntry key={c.id} c={c} viewer={viewer} />
        ))}
      </ul>
    </AccountPanel>
  );
}
