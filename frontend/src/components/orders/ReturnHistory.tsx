import { CircleCheck, CircleX, Clock3, PackageCheck, Truck, Undo2 } from 'lucide-react';
import type { ReactNode } from 'react';
import type { CancelRole } from '../../types/cancellation.ts';
import type { OrderReturn, ReturnStatus, SellerReturn } from '../../types/returns.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDateTime } from '../../utils/orderStatus.ts';
import { RETURN_REASON_LABELS, RETURN_STATUS_LABELS, refundStatusOf } from '../../utils/returns.ts';
import AccountPanel from '../account/AccountPanel.tsx';
import ItemPhoto from './ItemPhoto.tsx';
import RefundPill from './RefundPill.tsx';

const LOOK: Record<ReturnStatus, { icon: typeof Clock3; tone: string }> = {
  requested: { icon: Clock3, tone: 'pending' },
  approved: { icon: Truck, tone: 'refunded' },
  rejected: { icon: CircleX, tone: 'failed' },
  completed: { icon: CircleCheck, tone: 'paid' },
};

const WHO: Record<CancelRole, Record<CancelRole, string>> = {
  customer: { customer: 'You', seller: 'The seller', admin: 'ShopSphere' },
  seller: { customer: 'The customer', seller: 'Your shop', admin: 'ShopSphere' },
  admin: { customer: 'The customer', seller: 'The seller', admin: 'ShopSphere' },
};
const DID: Record<ReturnStatus, string> = { requested: 'asked to return', approved: 'approved', rejected: 'rejected', completed: 'received the items' };

export function ReturnStatusPill({ status }: { status: ReturnStatus }) {
  const { icon: Icon, tone } = LOOK[status];
  return (
    <span className={`pay-pill pay-pill--${tone}`}>
      <Icon size={13} aria-hidden="true" /> {RETURN_STATUS_LABELS[status]}
    </span>
  );
}

const NEXT_STEP: Record<CancelRole, Partial<Record<ReturnStatus, string>>> = {
  customer: {
    requested: 'The seller will answer soon. Keep the items as they are until then.',
    approved: 'Approved: send the items back in their original box. We refund you once they arrive.',
  },
  seller: {
    requested: 'Approve it if the items can come back, or reject it with a reason.',
    approved: 'Mark it received once the items are back with you.',
  },
  admin: {
    requested: 'Waiting for the seller to answer.',
    approved: 'Waiting for the items to come back.',
  },
};

interface ReturnEntryProps {
  r: OrderReturn | SellerReturn;
  viewer: CancelRole;
  /** The package it is from, when the order has several. */
  named?: boolean;
  intro?: ReactNode;
  action?: ReactNode;
}

/** One return: what, why, every answer, and the refund. */
export function ReturnEntry({ r, viewer, named, intro, action }: ReturnEntryProps) {
  const refund = 'refund' in r ? r.refund : null;
  const worth = r.items.reduce((n, i) => n + i.price * i.quantity, 0);
  const step = NEXT_STEP[viewer][r.status];
  return (
    <li className="cancel-entry return-entry">
      {intro}
      <header>
        <div>
          <strong>
            Return{named && ` · ${r.shopName || 'ShopSphere'}`}
          </strong>
          <time dateTime={r.at}>Asked {formatDateTime(r.at)}</time>
        </div>
        <span className="return-entry__pills">
          <ReturnStatusPill status={r.status} />
          {r.status === 'completed' && <RefundPill status={refundStatusOf(r)} />}
        </span>
      </header>
      <ul>
        {r.items.map((i) => (
          <li key={i.product}>
            <ItemPhoto image={i.image} size={40} />
            <span>{i.title}</span>
            <small>
              {i.quantity} × {formatPrice(i.price)}
            </small>
          </li>
        ))}
      </ul>
      <p className="cancel-entry__reason">
        <strong>{RETURN_REASON_LABELS[r.reason]}</strong>
        {r.description && <span>{r.description}</span>}
      </p>
      <ol className="return-entry__steps">
        {r.history.map((h, i) => (
          <li key={`${h.status}-${i}`}>
            <span>
              {WHO[viewer][h.by]} {DID[h.status]}
            </span>
            <time dateTime={h.at}>{formatDateTime(h.at)}</time>
            {h.note && <q>{h.note}</q>}
          </li>
        ))}
      </ol>
      {step && <p className="return-entry__next">{step}</p>}
      <footer>
        <span>
          Items worth <strong>{formatPrice(worth)}</strong>
        </span>
        {r.status === 'completed' && viewer !== 'seller' && refund && (
          <span>
            <Undo2 size={14} aria-hidden="true" /> {refund.status === 'refunded' ? 'Sent back' : 'To be sent back'}: <strong>{formatPrice(refund.amount)}</strong>
            {refund.reference && ` (${refund.reference})`}
          </span>
        )}
        {r.status === 'completed' && viewer !== 'customer' && (
          <span className={r.restocked ? 'is-restored' : ''}>
            <PackageCheck size={14} aria-hidden="true" /> {r.restocked ? 'Back in stock' : 'Kept out of stock'}
          </span>
        )}
        {action}
      </footer>
    </li>
  );
}

interface ReturnHistoryProps {
  returns: (OrderReturn | SellerReturn)[];
  viewer: CancelRole;
  /** What can be done about one of them (seller and admin). */
  actions?: (r: OrderReturn | SellerReturn) => ReactNode;
}

/** Every return of an order, newest first. Nothing at all when there is none. */
export default function ReturnHistory({ returns, viewer, actions }: ReturnHistoryProps) {
  if (!returns.length) return null;
  const named = new Set(returns.map((r) => r.fulfillmentId)).size > 1;
  return (
    <AccountPanel title="Returns" description={viewer === 'customer' ? 'Items you asked to send back, and where each request stands.' : 'Items the customer asked to send back.'}>
      <ul className="cancel-history">
        {[...returns].reverse().map((r) => (
          <ReturnEntry key={r.id} r={r} viewer={viewer} named={named} action={actions?.(r)} />
        ))}
      </ul>
    </AccountPanel>
  );
}
