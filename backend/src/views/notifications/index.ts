import type { AnnouncementCategory, FulfillmentStatus, NotificationType } from '@shopsphere/shared';
import { describeDevice } from '../../utils/userAgent.ts';
import type { SecurityEvent } from '../emails/accountEmails.ts';
import type { CancellationEmailData } from '../emails/cancellationEmails.ts';
import { BRAND, money } from '../emails/layout.ts';
import type { EmailItem, NewOrderEmailData, OrderEmailData, PackageEmailData } from '../emails/orderEmails.ts';

// What the notifications say and where they lead. Plain text: the page shows it as text, never as HTML.
// Order notifications are made from the same data as the email about the same event, so both agree.

export interface Notice {
  type: NotificationType;
  title: string;
  message: string;
  /** A page of this site. */
  link?: string;
  order?: { id: string; orderNumber: string };
  product?: string;
}

const short = (text: string, max = 60) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** "Phone × 2", "Phone and 2 other products" */
const what = (items: EmailItem[]) => {
  if (!items.length) return 'Your items';
  const [first, ...rest] = items;
  if (!rest.length) return first.quantity > 1 ? `${short(first.title)} × ${first.quantity}` : short(first.title);
  return `${short(first.title)} and ${rest.length} other ${rest.length === 1 ? 'product' : 'products'}`;
};

type AboutOrder = { orderId: string; orderNumber: string };
const forCustomer = (d: AboutOrder) => ({ link: `/my-orders/${d.orderId}`, order: { id: d.orderId, orderNumber: d.orderNumber } });
const forSeller = (d: AboutOrder) => ({ link: `/seller/orders/${d.orderId}`, order: { id: d.orderId, orderNumber: d.orderNumber } });

// ---------- The order as a whole, for the customer ----------

export const orderNotice = (event: 'placed' | 'shipped' | 'delivered' | 'cancelled' | 'paid', d: OrderEmailData): Notice => {
  const number = `#${d.orderNumber}`;
  const texts: Record<typeof event, Pick<Notice, 'type' | 'title' | 'message'>> = {
    placed: {
      type: 'order_placed',
      title: 'Order placed',
      message: `We’ve received your order ${number} for ${what(d.items)}. The total is ${money(d.total)}.`,
    },
    shipped: { type: 'order_shipped', title: 'Order shipped', message: `Your order ${number} is on its way to you.` },
    delivered: { type: 'order_delivered', title: 'Order delivered', message: `Your order ${number} was delivered. We hope you enjoy it!` },
    cancelled: {
      type: 'order_cancelled',
      title: 'Order cancelled',
      message: `Your order ${number} was cancelled.${d.paid ? ' Our support team will contact you about your refund.' : ''}`,
    },
    paid: { type: 'payment_received', title: 'Payment successful', message: `We’ve received your payment of ${money(d.total)} for order ${number}.` },
  };
  return { ...texts[event], ...forCustomer(d) };
};

// ---------- One seller's part, for the customer ----------

const PARCEL: Partial<Record<FulfillmentStatus, { type: NotificationType; title: string; text: string }>> = {
  confirmed: { type: 'order_confirmed', title: 'Order confirmed', text: 'was confirmed. The seller will start preparing it.' },
  processing: { type: 'order_processing', title: 'Order being prepared', text: 'is being prepared.' },
  packed: { type: 'order_packed', title: 'Order packed', text: 'is packed and waiting for the courier.' },
  shipped: { type: 'order_shipped', title: 'Order shipped', text: 'is on its way to you.' },
  out_for_delivery: { type: 'order_out_for_delivery', title: 'Out for delivery', text: 'is out for delivery and should reach you soon.' },
  delivery_failed: {
    type: 'order_delivery_failed',
    title: 'Delivery failed',
    text: 'couldn’t be delivered. Please check that your address and phone number are right.',
  },
  delivered: { type: 'order_delivered', title: 'Order delivered', text: 'was delivered. We hope you enjoy it!' },
  cancelled: { type: 'order_cancelled', title: 'Items cancelled', text: 'was cancelled and won’t be delivered.' },
};

/** null for a status there is nothing to tell about. */
export const parcelNotice = (d: PackageEmailData): Notice | null => {
  const about = PARCEL[d.status];
  if (!about) return null;
  // The news first: the bell shows only the first two lines.
  const from = d.shopName ? `From ${d.shopName}` : 'Items';
  return { type: about.type, title: about.title, message: `Your order #${d.orderNumber} ${about.text} ${from}: ${what(d.items)}.`, ...forCustomer(d) };
};

// ---------- For the seller ----------

/** Not who bought it: that is on the order's own page. */
export const newOrderNotice = (d: Omit<NewOrderEmailData, 'name'>): Notice => ({
  type: 'new_order',
  title: 'New order received',
  message: `Order #${d.orderNumber}: ${what(d.items)}, ${money(d.subtotal)} in total. Confirm it to get started.`,
  ...forSeller(d),
});

export const sellerPaidNotice = (d: AboutOrder): Notice => ({
  type: 'payment_received',
  title: 'Payment received',
  message: `The customer’s payment for order #${d.orderNumber} has arrived.`,
  ...forSeller(d),
});

// ---------- Cancellations ----------

export const cancellationNotice = (d: Omit<CancellationEmailData, 'name'>): Notice => {
  const number = `#${d.orderNumber}`;
  const refund = d.refund ? money(d.refund.amount) : '';
  if (d.event === 'refunded') {
    return { type: 'payment_refunded', title: 'Refund sent', message: `We’ve sent back ${refund} for order ${number}.`, ...forCustomer(d) };
  }
  if (d.event === 'asked') {
    return {
      type: 'cancel_requested',
      title: 'Cancellation requested',
      message: `A customer would like to cancel ${what(d.items)} in order ${number}. Reason: ${short(d.reason, 120)}`,
      ...forSeller(d),
    };
  }
  if (d.event === 'declined') {
    return {
      type: 'cancel_declined',
      title: 'Cancellation declined',
      message: `Your request to cancel ${what(d.items)} in order ${number} was declined.${d.answer ? ` ${short(d.answer, 160)}` : ''}`,
      ...forCustomer(d),
    };
  }
  const whole = d.status === 'Cancelled';
  const reason = short(d.reason, 120);
  const who = d.by ? ` by ${d.by === 'The customer' ? 'the customer' : d.by}` : '';
  const next = d.refund ? ` A refund of ${refund} will follow.` : '';
  return {
    type: 'order_cancelled',
    title: whole ? 'Order cancelled' : 'Items cancelled',
    message: `${whole ? `Order ${number} was` : `Part of order ${number} was`} cancelled${who}: ${what(d.items)}. Reason: ${reason}${/[.!?…]$/.test(reason) ? '' : '.'}${next}`,
    ...(d.to === 'seller' ? forSeller(d) : forCustomer(d)),
  };
};

// ---------- Products and the shop ----------

interface AboutProduct {
  id: string;
  title: string;
}
const productPage = ({ id }: AboutProduct) => ({ link: `/seller/products/${id}/edit`, product: id });

export const stockNotice = (p: AboutProduct, left: number): Notice =>
  left > 0
    ? { type: 'low_stock', title: 'Low stock', message: `Only ${left} left of “${short(p.title)}”. Restock soon to keep selling.`, ...productPage(p) }
    : { type: 'out_of_stock', title: 'Out of stock', message: `“${short(p.title)}” has sold out. Customers can’t order it until you restock.`, ...productPage(p) };

export type ProductChange = 'updated' | 'on_sale' | 'off_sale' | 'deleted';

/** What an admin did to a seller's product. */
export const productNotice = (p: AboutProduct, change: ProductChange): Notice => {
  const name = `“${short(p.title)}”`;
  const texts: Record<ProductChange, [title: string, message: string]> = {
    updated: ['Product updated', `The ${BRAND} team changed ${name}. Please check that everything is right.`],
    on_sale: ['Product approved', `The ${BRAND} team put ${name} on sale. Customers can order it now.`],
    off_sale: ['Product taken off sale', `The ${BRAND} team took ${name} off sale. Customers can’t see it any more.`],
    deleted: ['Product deleted', `The ${BRAND} team deleted ${name} from your shop.`],
  };
  const [title, message] = texts[change];
  return { type: `product_${change}`, title, message, ...(change === 'deleted' ? { link: '/seller/products' } : productPage(p)) };
};

export const shopNotice = (shopName: string, status: 'approved' | 'rejected', reason = ''): Notice =>
  status === 'approved'
    ? { type: 'shop_approved', title: 'Your shop is approved', message: `${shopName} is open: your products are on sale now.`, link: '/seller' }
    : {
        type: 'shop_rejected',
        title: 'Your shop was not approved',
        message: `${shopName} can’t sell at the moment.${reason ? ` Reason: ${short(reason, 250)}` : ''}`,
        link: '/seller',
      };

export const reviewNotice = ({ slug, title, rating, comment }: { slug: string; title: string; rating: number; comment: string }): Notice => ({
  type: 'new_review',
  title: `New ${rating}-star review`,
  message: `“${short(title)}”${comment ? `: ${short(comment.replace(/\s+/g, ' '), 140)}` : ' was rated by a customer.'}`,
  link: `/store/${slug}?tab=reviews`,
});

export const followerNotice = (slug: string): Notice => ({
  type: 'new_follower',
  title: 'New follower',
  message: 'A customer started following your shop.',
  link: `/store/${slug}`,
});

// ---------- The account ----------

export const welcomeNotice = ({ shopName, coupon }: { shopName: string; coupon: { code: string; percent: number } | null }): Notice => ({
  type: 'welcome',
  title: `Welcome to ${BRAND}`,
  message: [
    shopName ? `${shopName} is waiting for approval. You can already add your products.` : 'Good to have you here.',
    ...(coupon ? [`Your welcome coupon ${coupon.code} takes ${coupon.percent}% off your order.`] : []),
  ].join(' '),
  link: shopName ? '/seller' : coupon ? '/account/coupons' : '/shop',
});

export const profileNotice = (): Notice => ({
  type: 'profile_updated',
  title: 'Profile updated',
  message: 'Your profile information was changed.',
  link: '/account/profile',
});

export const emailVerifiedNotice = (): Notice => ({
  type: 'email_verified',
  title: 'Email address verified',
  message: 'Your email address is confirmed. Order updates will reach you there.',
  link: '/account/profile',
});

const SECURITY: Record<SecurityEvent, [title: string, message: string]> = {
  password_reset: ['Password changed', 'Your password was reset with an emailed code, and every device was signed out.'],
  password_changed: ['Password changed', 'Your password was changed. Your other devices were signed out.'],
  password_set: ['Password added', 'You can now also sign in with your email and a password.'],
  email_changed: ['Email address changed', 'Your account uses a new email address now.'],
  google_linked: ['Google sign-in added', 'You can now sign in with your Google account.'],
  two_factor_enabled: ['Two-step sign-in is on', 'Signing in now also takes a code that we email to you.'],
  two_factor_disabled: ['Two-step sign-in is off', 'Signing in no longer takes a code from your email.'],
  sign_in_paused: ['Sign-in was paused', 'Someone entered a wrong password several times, so signing in was paused for a while. Nobody got in.'],
  new_device: ['New device signed in', 'Your account was used on a new device.'],
};

export const securityNotice = (event: SecurityEvent, device?: { userAgent: string; location: string }): Notice => {
  const [title, text] = SECURITY[event];
  const { browser, os } = describeDevice(device?.userAgent ?? '');
  const where = os === 'Unknown system' ? 'on a new device' : `in ${browser} on ${os}`;
  return {
    type: 'security_alert',
    title,
    message: device
      ? `Your account was used ${where}${device.location ? `, near ${device.location}` : ''}. Not you? Change your password.`
      : event === 'sign_in_paused'
        ? text
        : `${text} Not you? Secure your account right away.`,
    link: '/account/security',
  };
};

// ---------- From the ShopSphere team ----------

/** An offer or a notice about the site, written by an admin (services/announcements.ts). */
export const announcementNotice = (a: { category: AnnouncementCategory; title: string; message: string; link?: string | null }): Notice => ({
  type: a.category === 'promotions' ? 'promotion' : 'system_update',
  title: a.title,
  message: a.message,
  ...(a.link && { link: a.link }),
});
