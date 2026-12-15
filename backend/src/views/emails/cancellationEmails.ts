import type { RefundStatus } from '@shopsphere/shared';
import { BRAND, money } from './layout.ts';
import { build, facts, factsText, itemList, itemListText, moment, paymentLabel, type EmailItem } from './orderEmails.ts';

// Emails about cancelled items, for the customer and for the seller who sold them.

export interface CancellationEmailData {
  name: string;
  to: 'customer' | 'seller';
  /**
   * cancelled: it happened. asked: the customer would like it, the seller has to answer. declined: the
   * seller or ShopSphere said no. refunded: the money was sent back.
   */
  event: 'cancelled' | 'asked' | 'declined' | 'refunded';
  orderId: string;
  orderNumber: string;
  /** A seller gets only their own. */
  items: EmailItem[];
  /** In words, with what was added to it. */
  reason: string;
  /** '': they did it themselves. */
  by: string;
  /** Of the order for the customer, of their part for a seller. */
  status: string;
  orderCancelled: boolean;
  at: Date;
  /** What the rest of the order costs. */
  total: number;
  /** null: nothing was paid. Only for the customer. */
  refund: { status: RefundStatus; amount: number; reference: string } | null;
  /** Why a request was declined. */
  answer?: string;
  /** It was cancelled because the seller or ShopSphere accepted the customer's request. */
  requested?: boolean;
  /** How the order is paid. Missing in emails queued before it was added. */
  paymentMethod?: string;
}

const REFUND_LABELS: Record<RefundStatus, string> = {
  pending: 'Refund pending',
  processing: 'Refund on its way',
  refunded: 'Refunded',
  failed: 'Refund delayed',
};

const forCustomer = (d: CancellationEmailData): [subject: string, title: string, intro: string] => {
  const order = `order #${d.orderNumber}`;
  if (d.event === 'refunded') {
    return [`Refund sent for ${order}`, 'Your refund was sent', `We’ve sent back ${money(d.refund?.amount ?? 0)} for the cancelled items below.`];
  }
  if (d.event === 'declined') {
    return [`Your cancellation request for ${order}`, 'Your order will still be delivered', 'You asked to cancel the items below. That wasn’t possible any more, so they’re still on their way to you.'];
  }
  const paying = d.refund
    ? ` You’ll get ${money(d.refund.amount)} back. We’ll email you when it’s sent.`
    : d.orderCancelled
      ? ' You haven’t been charged, so there is nothing to pay.'
      : ` You won’t be charged for them: the rest of your order comes to ${money(d.total)}.`;
  const what = d.orderCancelled ? 'your order has' : 'the items below have';
  return [
    `${d.orderCancelled ? 'Your Order Has Been Cancelled' : 'Some Items in Your Order Have Been Cancelled'} – Order #${d.orderNumber}`,
    d.orderCancelled ? 'Your order was cancelled' : 'Some of your items were cancelled',
    (d.by
      ? `We’re sorry to inform you that ${what} been cancelled by ${d.by}, so ${d.orderCancelled ? 'it' : 'they'} won’t be delivered.`
      : `As you asked, ${what} been cancelled.`) +
      ' Please review the cancellation details below.' +
      paying,
  ];
};

const forSeller = (d: CancellationEmailData): [subject: string, title: string, intro: string] =>
  d.event === 'asked'
    ? [
        `Cancellation request for order #${d.orderNumber}`,
        'A customer would like to cancel',
        'You’re already preparing these items, so it’s your decision. Please accept or decline the request before you send the parcel.',
      ]
    : [
        `Items cancelled in order #${d.orderNumber}`,
        'Please don’t send these items',
        `${d.by} cancelled the items below. They’re back in your stock.`,
      ];

export const cancellationEmail = (d: CancellationEmailData) => {
  const [subject, title, intro] = d.to === 'seller' ? forSeller(d) : forCustomer(d);
  const refund = d.refund ? `${REFUND_LABELS[d.refund.status]}: ${money(d.refund.amount)}` : 'Not needed, nothing was paid';
  const rows: [string, string | undefined][] = [
    ['Order', `#${d.orderNumber}`],
    ['Status', d.status],
    [d.event === 'asked' ? 'Asked on' : d.event === 'cancelled' ? 'Cancelled on' : 'Updated', moment(d.at)],
    ['Cancelled by', d.event === 'cancelled' ? d.by || 'You' : undefined],
    ['Reason', d.reason],
    ['Answer', d.answer],
    ['Payment', d.to === 'customer' && d.paymentMethod ? paymentLabel({ paymentMethod: d.paymentMethod }) : undefined],
    [d.orderCancelled ? 'Order total' : 'Rest of your order', d.to === 'customer' && d.event === 'cancelled' ? money(d.total) : undefined],
    ['Refund', d.to === 'customer' && d.event !== 'declined' ? refund : undefined],
    ['Refund reference', d.event === 'refunded' ? d.refund?.reference : undefined],
  ];
  return build(
    {
      name: d.name,
      orderNumber: d.orderNumber,
      path: d.to === 'seller' ? `/seller/orders/${d.orderId}` : `/my-orders/${d.orderId}`,
      ...(d.to === 'seller' && { because: `you sell on ${BRAND} and order #${d.orderNumber} has items of yours` }),
    },
    {
      subject,
      title,
      intro,
      html: [facts(rows), itemList(d.items)],
      text: [...factsText(rows), '', ...itemListText(d.items)],
      cta: d.event === 'asked' ? 'Answer the request' : 'View order details',
    },
  );
};
