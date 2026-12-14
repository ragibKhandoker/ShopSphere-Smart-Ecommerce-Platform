import type { FulfillmentStatus } from '@shopsphere/shared';
import { BRAND, VIOLET, button, day, escapeHtml, firstName, heading, layout, money, paragraph, signOff, textFooter, textLink } from './layout.ts';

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
}

const PAYMENT_LABELS: Record<string, string> = { cod: 'Cash on delivery' };

export const moment = (d: Date) => d.toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Dhaka' });
const orderPath = (d: { orderId: string }) => `/my-orders/${d.orderId}`;
const paymentLabel = (d: { paymentMethod: string }) => PAYMENT_LABELS[d.paymentMethod] ?? d.paymentMethod;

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

const itemsTable = (d: OrderEmailData) => {
  const row = (label: string, value: string, strong = false) => `<tr>
        <td colspan="2" style="padding:${strong ? '10px' : '6px'} 0 0;font-size:${strong ? 16 : 14}px;${strong ? 'font-weight:700;color:#0F172A;' : 'color:#64748B;'}">${label}</td>
        <td align="right" style="padding:${strong ? '10px' : '6px'} 0 0;font-size:${strong ? 16 : 14}px;color:#0F172A;white-space:nowrap;${strong ? 'font-weight:700;' : ''}">${value}</td>
      </tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
      ${itemRows(d.items)}
      <tr><td colspan="3" style="height:8px;font-size:0;line-height:0;">&nbsp;</td></tr>
      ${row('Subtotal', money(d.itemsTotal))}
      ${d.discount ? row(escapeHtml(discountLabel(d)), `-${money(d.discount)}`) : ''}
      ${row('Delivery', escapeHtml(deliveryLabel(d)))}
      ${row('Total', money(d.total), true)}
    </table>`;
};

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

interface OrderEmail {
  subject: string;
  title: string;
  intro: string;
  html: string[];
  text: string[];
  cta?: string;
}

/** `path`: where the button leads, when that isn't the customer's own order page. `because`: why they get it. */
type Recipient = Pick<OrderEmailData, 'name' | 'orderNumber'> & ({ orderId: string; path?: undefined } | { path: string }) & { because?: string };

export const build = (d: Recipient, { subject, title, intro, html, text, cta = 'View order details' }: OrderEmail, path = d.path ?? orderPath(d)) => ({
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
      signOff,
    ].join('\n'),
  }),
  text: [`Hello ${firstName(d.name)},`, '', intro, '', ...text, '', ...textLink(cta, path), ...textFooter()].join('\n'),
});

export const orderConfirmationEmail = (d: OrderEmailData) => {
  const rows: [string, string | undefined][] = [
    ['Order', `#${d.orderNumber}`],
    ['Date', moment(d.placedAt)],
    ['Payment', paymentLabel(d)],
  ];
  return build(d, {
    subject: `Order confirmed: #${d.orderNumber}`,
    title: 'Thank you for your order!',
    intro: `We’ve received your order and are getting it ready.${
      d.paymentMethod === 'cod' ? ` You’ll pay ${money(d.total)} in cash when it’s delivered.` : ''
    } We’ll email you when it ships.`,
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

export const orderShippedEmail = (d: OrderEmailData) => {
  const s = d.shipment ?? {};
  const rows: [string, string | undefined][] = [
    ['Order', `#${d.orderNumber}`],
    ['Status', 'Shipped'],
    ['Shipped on', moment(d.at)],
    ['Courier', s.courier],
    ['Tracking number', s.trackingNumber],
    ['Expected by', deliveryDay(s.estimatedDelivery)],
  ];
  const link = s.trackingUrl
    ? paragraph(`<a href="${escapeHtml(s.trackingUrl)}" style="color:${VIOLET};font-weight:700;">Track it on the courier’s website</a>`)
    : '';
  return build(d, {
    subject: `Your order #${d.orderNumber} is on its way`,
    title: 'Your order has shipped',
    intro: `Good news: your order is on its way to you.${
      d.paymentMethod === 'cod' && !d.paid ? ` Please keep ${money(d.total)} ready for the courier.` : ''
    }`,
    html: [facts(rows), link, addressBlock(d)],
    text: [...factsText(rows), ...(s.trackingUrl ? [`Courier tracking: ${s.trackingUrl}`] : []), '', 'Delivery address:', ...addressLines(d)],
  });
};

export type StatusEmail = 'delivered' | 'cancelled';

export const orderStatusEmail = (d: OrderEmailData & { status: StatusEmail }) => {
  const delivered = d.status === 'delivered';
  const rows: [string, string | undefined][] = [
    ['Order', `#${d.orderNumber}`],
    ['Status', delivered ? 'Delivered' : 'Cancelled'],
    ['Updated', moment(d.at)],
    ['Total', money(d.total)],
  ];
  return build(d, {
    subject: `Order #${d.orderNumber} was ${d.status}`,
    title: delivered ? 'Your order was delivered' : 'Your order was cancelled',
    intro: delivered
      ? 'Your order has been handed over. We hope you enjoy it! If something isn’t right, contact us within 7 days.'
      : `Your order was cancelled and won’t be delivered. ${
          d.paid ? 'Our support team will contact you about your refund.' : 'You haven’t been charged, so there is nothing to pay.'
        }`,
    html: [facts(rows)],
    text: factsText(rows),
  });
};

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

/** What a cancellation means for the money. */
const afterCancelling = (d: PackageEmailData) => {
  if (d.paid) return ' Our support team will contact you about your refund.';
  return d.orderCancelled
    ? ' You haven’t been charged, so there is nothing to pay.'
    : ` You won’t be charged for them: the rest of your order comes to ${money(d.total)}.`;
};

export const packageUpdateEmail = (d: PackageEmailData) => {
  const { label, subject, intro } = PACKAGE_STATUS[d.status];
  const cancelled = d.status === 'cancelled';
  const onTheWay = d.status === 'shipped' || d.status === 'out_for_delivery';
  const s: Shipment = (onTheWay && d.shipment) || {};
  const rows: [string, string | undefined][] = [
    ['Order', `#${d.orderNumber}`],
    ['Sold by', d.shopName || BRAND],
    ['Status', d.previousStatus ? `${PACKAGE_STATUS[d.previousStatus].label} → ${label}` : label],
    ['Updated', moment(d.at)],
    ['Reason', cancelled ? d.cancelReason : undefined],
    ['Courier', s.courier],
    ['Tracking number', s.trackingNumber],
    ['Expected by', deliveryDay(s.estimatedDelivery)],
  ];
  const link = s.trackingUrl
    ? paragraph(`<a href="${escapeHtml(s.trackingUrl)}" style="color:${VIOLET};font-weight:700;">Track it on the courier’s website</a>`)
    : '';
  return build(d, {
    subject: `${d.partOfOrder ? 'Part of order' : 'Order'} #${d.orderNumber} ${subject}`,
    title: `${d.partOfOrder ? 'Part of your order' : 'Your order'} ${subject}`,
    intro: intro + (cancelled ? afterCancelling(d) : ''),
    html: [facts(rows), link, itemList(d.items)],
    text: [
      ...factsText(rows),
      ...(s.trackingUrl ? [`Courier tracking: ${s.trackingUrl}`] : []),
      '',
      ...itemListText(d.items),
    ],
    cta: 'Track your order',
  });
};
