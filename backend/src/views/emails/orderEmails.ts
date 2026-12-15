import type { FulfillmentStatus } from '@shopsphere/shared';
import { BRAND, button, day, escapeHtml, firstName, heading, layout, money, paragraph, secondaryButton, signOff, textFooter, textLink } from './layout.ts';

// Emails about an order. They show what was saved with the order, never the product as it is now.

export interface Shipment {
  courier?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  /** YYYY-MM-DD */
  estimatedDelivery?: string;
}

export interface EmailItem {
  title: string;
  image: string;
  price: number;
  quantity: number;
}

export interface OrderEmailData {
  name: string;
  orderId: string;
  orderNumber: string;
  placedAt: Date;
  items: EmailItem[];
  itemsTotal: number;
  shippingFee: number;
  /** Taken off by a coupon. */
  discount?: number;
  couponCode?: string;
  /** The delivery fee that the coupon saved. */
  shippingDiscount?: number;
  /** What the customer wrote to the seller. */
  sellerNote?: string;
  total: number;
  paymentMethod: string;
  shippingAddress: { fullName: string; phone: string; street: string; city: string; state: string; postalCode: string; country: string };
  shipment?: Shipment;
  /** When this happened: shipped, delivered, paid… */
  at: Date;
  /** The order was already paid for (matters when it is cancelled). */
  paid?: boolean;
  /** From a payment gateway. Cash on delivery has none. */
  transactionId?: string;
  /** Some items came from a seller's store, so they can be reviewed once delivered and paid for. */
  reviewable?: boolean;
}

const PAYMENT_LABELS: Record<string, string> = { cod: 'Cash on delivery' };

export const moment = (d: Date) => d.toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Dhaka' });
const orderPath = (d: { orderId: string }) => `/my-orders/${d.orderId}`;
export const paymentLabel = (d: { paymentMethod: string }) => PAYMENT_LABELS[d.paymentMethod] ?? d.paymentMethod;

/** A small copy of the photo. Photos on our own server have no public address, so they are left out. */
const thumbnail = (url: string) => {
  if (!/^https:\/\//i.test(url)) return '';
  if (url.includes('res.cloudinary.com')) return url.replace('/image/upload/', '/image/upload/c_fill,w_128,h_128,q_auto/');
  if (!url.startsWith('https://images.unsplash.com/')) return url;
  return `${url.split('?')[0]}?w=128&h=128&fit=crop&auto=format&q=70`;
};

const discountLabel = (d: OrderEmailData) => (d.couponCode ? `Discount (${d.couponCode})` : 'Discount');

const deliveryLabel = (d: OrderEmailData) => {
  if (d.shippingFee) return money(d.shippingFee);
  return d.shippingDiscount && d.couponCode ? `Free (${d.couponCode})` : 'Free';
};

const itemRows = (items: EmailItem[]) =>
  items
    .map((i) => {
      const photo = thumbnail(i.image);
      return `<tr>
        <td width="64" style="padding:12px 12px 12px 0;border-bottom:1px solid #E5E7EB;vertical-align:top;">${
          photo
            ? `<img src="${escapeHtml(photo)}" width="64" height="64" alt="" style="display:block;border-radius:10px;border:0;">`
            : '<div style="width:64px;height:64px;border-radius:10px;background:#F3EFFF;"></div>'
        }</td>
        <td style="padding:12px 8px 12px 0;border-bottom:1px solid #E5E7EB;vertical-align:top;font-size:14px;line-height:20px;">
          <strong style="color:#0F172A;">${escapeHtml(i.title)}</strong><br>
          <span style="color:#64748B;">${money(i.price)} &times; ${i.quantity}</span>
        </td>
        <td align="right" style="padding:12px 0;border-bottom:1px solid #E5E7EB;vertical-align:top;font-size:14px;line-height:20px;font-weight:700;color:#0F172A;white-space:nowrap;">${money(i.price * i.quantity)}</td>
      </tr>`;
    })
    .join('\n');

/** Only the products, without totals. */
export const itemList = (items: EmailItem[]) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">${itemRows(items)}</table>`;
export const itemListText = (items: EmailItem[]) => items.map((i) => `- ${i.title} (${money(i.price)} x ${i.quantity})`);

/** `label` is HTML: escape what a person typed. */
const totalRow = (label: string, value: string, strong = false) => `<tr>
        <td colspan="2" style="padding:${strong ? '10px' : '6px'} 0 0;font-size:${strong ? 16 : 14}px;${strong ? 'font-weight:700;color:#0F172A;' : 'color:#64748B;'}">${label}</td>
        <td align="right" style="padding:${strong ? '10px' : '6px'} 0 0;font-size:${strong ? 16 : 14}px;color:#0F172A;white-space:nowrap;${strong ? 'font-weight:700;' : ''}">${value}</td>
      </tr>`;

const itemsTable = (d: OrderEmailData) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
      ${itemRows(d.items)}
      <tr><td colspan="3" style="height:8px;font-size:0;line-height:0;">&nbsp;</td></tr>
      ${totalRow('Subtotal', money(d.itemsTotal))}
      ${d.discount ? totalRow(escapeHtml(discountLabel(d)), `-${money(d.discount)}`) : ''}
      ${totalRow('Delivery', escapeHtml(deliveryLabel(d)))}
      ${totalRow('Total', money(d.total), true)}
    </table>`;

/** Label / value rows in a tinted box. Rows without a value are left out, never filled with a guess. */
export const facts = (rows: [label: string, value: string | undefined][]) => {
  const known = rows.filter((r): r is [string, string] => Boolean(r[1]));
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#F8FAFC;border-radius:12px;">
      <tr><td style="padding:10px 16px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0">
      ${known
        .map(
          ([label, value]) => `<tr>
        <td style="padding:6px 12px 6px 0;font-size:14px;line-height:20px;color:#64748B;vertical-align:top;white-space:nowrap;">${escapeHtml(label)}</td>
        <td align="right" style="padding:6px 0;font-size:14px;line-height:20px;font-weight:700;color:#0F172A;word-break:break-word;">${escapeHtml(value)}</td>
      </tr>`,
        )
        .join('\n')}
      </table></td></tr>
    </table>`;
};
export const factsText = (rows: [string, string | undefined][]) => rows.filter((r) => r[1]).map(([label, value]) => `${label}: ${value}`);

const addressLines = ({ shippingAddress: a }: OrderEmailData) => [
  a.fullName,
  a.street,
  `${a.city}, ${a.state} ${a.postalCode}`,
  a.country,
  a.phone,
];
const addressBlock = (d: OrderEmailData) => `<h2 style="margin:0 0 6px;font-size:15px;color:#0F172A;">Delivery address</h2>
    <p style="margin:0 0 24px;font-size:14px;line-height:21px;color:#475569;">${addressLines(d).map(escapeHtml).join('<br>')}</p>`;

const noteBlock = (d: { sellerNote?: string }, title = 'Your note to the seller') =>
  d.sellerNote
    ? `<h2 style="margin:0 0 6px;font-size:15px;color:#0F172A;">${title}</h2>
    <p style="margin:0 0 24px;font-size:14px;line-height:21px;color:#475569;word-break:break-word;">${escapeHtml(d.sellerNote).replaceAll('\n', '<br>')}</p>`
    : '';

const itemsText = (d: OrderEmailData) => [
  ...d.items.map((i) => `- ${i.title} (${money(i.price)} x ${i.quantity}) = ${money(i.price * i.quantity)}`),
  '',
  `Subtotal: ${money(d.itemsTotal)}`,
  ...(d.discount ? [`${discountLabel(d)}: -${money(d.discount)}`] : []),
  `Delivery: ${deliveryLabel(d)}`,
  `Total: ${money(d.total)}`,
];

/**
 * The items shown and what they add up to. The full bill (subtotal, discount, delivery, total) only when the
 * items shown are all of the order as it was billed; after part of it was cancelled, or for one seller's part,
 * the items' own sum and the order's total as it is now, so no line ever disagrees with another.
 */
const orderSummary = (d: OrderEmailData & { partOfOrder?: boolean; shopName?: string }) => {
  const shown = d.items.reduce((sum, i) => sum + i.price * i.quantity, 0);
  if (!d.partOfOrder && shown === d.itemsTotal) return { html: itemsTable(d), text: itemsText(d) };
  const label = d.partOfOrder ? `Items from ${d.shopName || BRAND}` : 'Items';
  return {
    html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
      ${itemRows(d.items)}
      <tr><td colspan="3" style="height:8px;font-size:0;line-height:0;">&nbsp;</td></tr>
      ${totalRow(escapeHtml(label), money(shown))}
      ${totalRow('Order total', money(d.total), true)}
    </table>`,
    text: [
      ...d.items.map((i) => `- ${i.title} (${money(i.price)} x ${i.quantity}) = ${money(i.price * i.quantity)}`),
      '',
      `${label}: ${money(shown)}`,
      `Order total: ${money(d.total)}`,
    ],
  };
};

interface Action {
  label: string;
  /** A page of this site, or a courier's tracking page. */
  href: string;
}

interface OrderEmail {
  subject: string;
  title: string;
  intro: string;
  html: string[];
  text: string[];
  cta?: string;
  /** Outlined buttons under the main one. */
  more?: Action[];
}

/** "Your Order Has Been Delivered – Order #SS-…", the same form for every order email to the customer. */
const subjectFor = (d: { orderNumber: string }, what: string) => `${what} – Order #${d.orderNumber}`;

/** `path`: where the button leads, when that isn't the customer's own order page. `because`: why they get it. */
type Recipient = Pick<OrderEmailData, 'name' | 'orderNumber'> & ({ orderId: string; path?: undefined } | { path: string }) & { because?: string };

const moreText = (more: Action[]) =>
  more.flatMap(({ label, href }) => (href.startsWith('/') ? textLink(label, href) : [`${label}: ${href}`, '']));

export const build = (d: Recipient, { subject, title, intro, html, text, cta = 'View order details', more = [] }: OrderEmail, path = d.path ?? orderPath(d)) => ({
  subject,
  html: layout({
    preheader: intro,
    hasCode: false,
    reason: d.because ?? `you placed order #${d.orderNumber} on ${BRAND}`,
    body: [
      heading(title),
      paragraph(`Hello ${escapeHtml(firstName(d.name))},`),
      paragraph(escapeHtml(intro)),
      ...html,
      button(cta, path),
      ...more.map((a) => secondaryButton(a.label, a.href)),
      signOff,
    ].join('\n'),
  }),
  text: [`Hello ${firstName(d.name)},`, '', intro, '', ...text, '', ...textLink(cta, path), ...moreText(more), ...textFooter()].join('\n'),
});

/** The receipt for a new order. "Confirmed" comes later, from the seller (`confirmedEmail`). */
export const orderConfirmationEmail = (d: OrderEmailData) => {
  const rows: [string, string | undefined][] = [
    ['Order', `#${d.orderNumber}`],
    ['Date', moment(d.placedAt)],
    ['Payment', paymentLabel(d)],
  ];
  return build(d, {
    subject: subjectFor(d, 'We’ve Received Your Order'),
    title: 'Thank you for your order!',
    intro: `We’ve received your order. We’ll email you as soon as it’s confirmed, and again when it ships.${
      d.paymentMethod === 'cod' ? ` You’ll pay ${money(d.total)} in cash when it’s delivered.` : ''
    }`,
    html: [facts(rows), itemsTable(d), addressBlock(d), noteBlock(d)],
    text: [...factsText(rows), '', ...itemsText(d), '', 'Delivery address:', ...addressLines(d), ...(d.sellerNote ? ['', 'Your note to the seller:', d.sellerNote] : [])],
    cta: 'Track your order',
  });
};

/** Only from the server's own record of a payment (see services/orderNotifications.ts). */
export const paymentConfirmationEmail = (d: OrderEmailData) => {
  const rows: [string, string | undefined][] = [
    ['Amount', money(d.total)],
    ['Status', 'Paid'],
    ['Method', paymentLabel(d)],
    ['Date', moment(d.at)],
    ['Transaction ID', d.transactionId],
    ['Order', `#${d.orderNumber}`],
  ];
  return build(d, {
    subject: `Payment received for order #${d.orderNumber}`,
    title: 'Payment received',
    intro: `We’ve received your payment of ${money(d.total)}. Thank you! Keep this email as your receipt.`,
    html: [facts(rows)],
    text: factsText(rows),
  });
};

/** "2026-12-15" as a date people read. */
const deliveryDay = (value?: string) => (value ? day(new Date(`${value}T00:00:00+06:00`)) : undefined);

// ---------- Confirmed, shipped, delivered, cancelled ----------
//
// The same four emails for the whole order (an admin moved it) and for one seller's part of it. They show
// only what the order has saved: no tracking number, delivery date or refund is ever made up.

/** One seller's part, or the whole order when `partOfOrder` is false. */
type StepData = OrderEmailData & { partOfOrder?: boolean; shopName?: string; orderCancelled?: boolean; cancelReason?: string };

/** The shop of one seller's part; the whole order (an admin moved it) names none. */
const seller = (d: StepData) => d.shopName || (d.partOfOrder ? BRAND : undefined);

export const confirmedEmail = (d: StepData) => {
  const s = d.shipment ?? {};
  const rows: [string, string | undefined][] = [
    ['Order', `#${d.orderNumber}`],
    ['Order date', moment(d.placedAt)],
    ['Confirmed on', moment(d.at)],
    ['Sold by', seller(d)],
    ['Payment', paymentLabel(d)],
    ['Expected by', deliveryDay(s.estimatedDelivery)],
  ];
  const summary = orderSummary(d);
  return build(d, {
    subject: subjectFor(d, d.partOfOrder ? 'Part of Your Order Has Been Confirmed' : 'Your Order Has Been Confirmed'),
    title: d.partOfOrder ? 'Part of your order is confirmed' : 'Your order is confirmed',
    intro: d.partOfOrder
      ? `Good news! ${d.shopName || BRAND} has confirmed your items below and is now preparing them for shipment. You can track your order using the button below.`
      : 'Good news! Your order has been successfully confirmed. Our team is now preparing your items for shipment. You can track your order using the button below.',
    html: [facts(rows), summary.html, addressBlock(d)],
    text: [...factsText(rows), '', ...summary.text, '', 'Delivery address:', ...addressLines(d)],
    cta: 'View order',
  });
};

export const shippedEmail = (d: StepData) => {
  const s = d.shipment ?? {};
  const tracking = Boolean(s.trackingNumber || s.trackingUrl);
  const rows: [string, string | undefined][] = [
    ['Order', `#${d.orderNumber}`],
    ['Shipped on', moment(d.at)],
    ['Sold by', seller(d)],
    ['Courier', s.courier],
    ['Tracking number', s.trackingNumber],
    ['Expected by', deliveryDay(s.estimatedDelivery)],
  ];
  return build(d, {
    subject: subjectFor(d, d.partOfOrder ? 'Part of Your Order Is On Its Way!' : 'Your Order Is On Its Way!'),
    title: d.partOfOrder ? 'Part of your order is on its way' : 'Your order is on its way',
    intro:
      `Great news! ${d.partOfOrder ? `Your items from ${d.shopName || BRAND} have` : 'Your order has'} been shipped and ${d.partOfOrder ? 'are' : 'is'} on ${
        d.partOfOrder ? 'their' : 'its'
      } way to you.` +
      (tracking ? ' Use your tracking information below to follow your package.' : '') +
      (d.paymentMethod === 'cod' && !d.paid ? ` Please keep ${money(d.total)} ready for the courier.` : ''),
    html: [facts(rows), itemList(d.items), addressBlock(d)],
    text: [...factsText(rows), '', ...itemListText(d.items), '', 'Delivery address:', ...addressLines(d)],
    cta: 'View order',
    more: s.trackingUrl ? [{ label: 'Track shipment', href: s.trackingUrl }] : [],
  });
};

export const deliveredEmail = (d: StepData) => {
  // Reviews open once the order is delivered and paid for, and only for products of sellers' stores.
  const review = Boolean(d.paid && d.reviewable);
  const rows: [string, string | undefined][] = [
    ['Order', `#${d.orderNumber}`],
    ['Delivered on', moment(d.at)],
    ['Sold by', seller(d)],
    ['Order total', money(d.total)],
  ];
  return build(d, {
    subject: subjectFor(d, d.partOfOrder ? 'Part of Your Order Has Been Delivered' : 'Your Order Has Been Delivered'),
    title: d.partOfOrder ? 'Part of your order was delivered' : 'Your order was delivered',
    intro:
      `${d.partOfOrder ? `Your items from ${d.shopName || BRAND} have` : 'Your order has'} been successfully delivered. We hope you enjoy your purchase. Thank you for shopping with us!` +
      (review ? ' Tell other shoppers what you think with a quick review.' : '') +
      ' If something isn’t right, contact us within 7 days.',
    html: [facts(rows), itemList(d.items)],
    text: [...factsText(rows), '', ...itemListText(d.items)],
    cta: 'View order',
    more: review ? [{ label: 'Review your products', href: `${orderPath(d)}#items` }] : [],
  });
};

/** What a cancellation means for the money. Never says a refund was made: a refund has its own email. */
const afterCancelling = (d: StepData, whole: boolean) => {
  if (d.paid) return ' Our support team will contact you about your refund.';
  return whole ? ' You haven’t been charged, so there is nothing to pay.' : ` You won’t be charged for them: the rest of your order comes to ${money(d.total)}.`;
};

export const cancelledEmail = (d: StepData) => {
  const whole = !d.partOfOrder || Boolean(d.orderCancelled);
  const rows: [string, string | undefined][] = [
    ['Order', `#${d.orderNumber}`],
    ['Cancelled on', moment(d.at)],
    ['Sold by', seller(d)],
    ['Reason', d.cancelReason],
    ['Payment', paymentLabel(d)],
    [whole ? 'Order total' : 'Rest of your order', money(d.total)],
  ];
  return build(d, {
    subject: subjectFor(d, whole ? 'Your Order Has Been Cancelled' : 'Some Items in Your Order Have Been Cancelled'),
    title: whole ? 'Your order was cancelled' : 'Some of your items were cancelled',
    intro:
      `We’re sorry to inform you that ${whole ? 'your order has' : 'the items below have'} been cancelled. Please review the cancellation details below.` +
      afterCancelling(d, whole),
    html: [facts(rows), itemList(d.items)],
    text: [...factsText(rows), '', ...itemListText(d.items)],
  });
};

/** An admin shipped the whole order. */
export const orderShippedEmail = (d: OrderEmailData) => shippedEmail(d);

export type StatusEmail = 'delivered' | 'cancelled';

/** An admin delivered or cancelled the whole order. */
export const orderStatusEmail = (d: OrderEmailData & { status: StatusEmail }) =>
  d.status === 'delivered' ? deliveredEmail(d) : cancelledEmail({ ...d, orderCancelled: true });

// ---------- A new order, for each seller in it ----------

export interface NewOrderEmailData {
  /** The seller's. */
  name: string;
  orderId: string;
  orderNumber: string;
  placedAt: Date;
  /** Only what this seller sold, before coupons. */
  items: EmailItem[];
  subtotal: number;
  customerName: string;
  city: string;
  paymentMethod: string;
  sellerNote?: string;
}

/** The address, phone number and email of the customer stay in the Seller Center. */
export const newOrderEmail = (d: NewOrderEmailData) => {
  const rows: [string, string | undefined][] = [
    ['Order', `#${d.orderNumber}`],
    ['Date', moment(d.placedAt)],
    ['Customer', d.customerName],
    ['Deliver to', d.city],
    ['Payment', paymentLabel(d)],
    ['Your items', money(d.subtotal)],
  ];
  return build(
    { name: d.name, orderNumber: d.orderNumber, path: `/seller/orders/${d.orderId}`, because: `you sell on ${BRAND} and order #${d.orderNumber} has items of yours` },
    {
      subject: `New order: #${d.orderNumber}`,
      title: 'You have a new order',
      intro: 'A customer ordered the items below. Please confirm the order in the Seller Center, so they know you’re on it.',
      html: [facts(rows), itemList(d.items), noteBlock(d, 'Customer note')],
      text: [...factsText(rows), '', ...itemListText(d.items), ...(d.sellerNote ? ['', 'Customer note:', d.sellerNote] : [])],
      cta: 'View and confirm',
    },
  );
};

// ---------- One seller's part of an order ----------

export interface PackageEmailData extends OrderEmailData {
  /** '' for ShopSphere's own products. */
  shopName: string;
  previousStatus: FulfillmentStatus | null;
  status: FulfillmentStatus;
  /** The order has other parts as well. `items` are only those of this one. */
  partOfOrder: boolean;
  cancelReason?: string;
  /** The last part was cancelled, so the whole order is. */
  orderCancelled: boolean;
}

const PACKAGE_STATUS: Record<FulfillmentStatus, { label: string; subject: string; intro: string }> = {
  pending: { label: 'Pending', subject: 'was received', intro: 'The seller has received your order.' },
  confirmed: { label: 'Confirmed', subject: 'is confirmed', intro: 'The seller has confirmed your order and will start preparing it.' },
  processing: { label: 'Processing', subject: 'is being prepared', intro: 'The seller is getting your items ready.' },
  packed: { label: 'Packed', subject: 'is packed', intro: 'Your items are packed and waiting for the courier.' },
  shipped: { label: 'Shipped', subject: 'is on its way', intro: 'Good news: your parcel is on its way to you.' },
  out_for_delivery: { label: 'Out for delivery', subject: 'is out for delivery', intro: 'Your parcel is out for delivery and should reach you soon.' },
  delivery_failed: {
    label: 'Delivery failed',
    subject: 'couldn’t be delivered',
    intro: 'The courier couldn’t hand over your parcel. It will be sent again, or we’ll contact you. Please check that your address and phone number are right.',
  },
  delivered: {
    label: 'Delivered',
    subject: 'was delivered',
    intro: 'Your parcel has been handed over. We hope you enjoy it! If something isn’t right, contact us within 7 days.',
  },
  cancelled: { label: 'Cancelled', subject: 'was cancelled', intro: 'These items had to be cancelled, so they won’t be delivered.' },
  returned: { label: 'Returned', subject: 'was returned', intro: 'Your items were returned to the seller.' },
};

export const packageUpdateEmail = (d: PackageEmailData) => {
  if (d.status === 'confirmed') return confirmedEmail(d);
  if (d.status === 'shipped') return shippedEmail(d);
  if (d.status === 'delivered') return deliveredEmail(d);
  if (d.status === 'cancelled') return cancelledEmail(d);

  const { label, subject, intro } = PACKAGE_STATUS[d.status];
  const onTheWay = d.status === 'out_for_delivery';
  const s: Shipment = (onTheWay && d.shipment) || {};
  const rows: [string, string | undefined][] = [
    ['Order', `#${d.orderNumber}`],
    ['Sold by', d.shopName || BRAND],
    ['Status', d.previousStatus ? `${PACKAGE_STATUS[d.previousStatus].label} → ${label}` : label],
    ['Updated', moment(d.at)],
    ['Courier', s.courier],
    ['Tracking number', s.trackingNumber],
    ['Expected by', deliveryDay(s.estimatedDelivery)],
  ];
  return build(d, {
    subject: `${d.partOfOrder ? 'Part of order' : 'Order'} #${d.orderNumber} ${subject}`,
    title: `${d.partOfOrder ? 'Part of your order' : 'Your order'} ${subject}`,
    intro,
    html: [facts(rows), itemList(d.items)],
    text: [...factsText(rows), '', ...itemListText(d.items)],
    cta: 'Track your order',
    more: s.trackingUrl ? [{ label: 'Track shipment', href: s.trackingUrl }] : [],
  });
};
