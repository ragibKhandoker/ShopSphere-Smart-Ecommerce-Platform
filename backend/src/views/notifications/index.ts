import type { FulfillmentStatus, NotificationDetails, NotificationPreferenceCategory, NotificationType } from '@shopsphere/shared';
import { TOUR_LINK } from '../../config/onboardingConfig.ts';
import { describeDevice } from '../../utils/userAgent.ts';
import { isMandatorySecurityEvent, type SecurityEvent } from '../emails/accountEmails.ts';
import type { CancellationEmailData } from '../emails/cancellationEmails.ts';
import { BRAND, money } from '../emails/layout.ts';
import { rewardText } from '../emails/referralEmails.ts';
import type { EmailItem, NewOrderEmailData, OrderEmailData, PackageEmailData, Shipment } from '../emails/orderEmails.ts';

// What the notifications say and where they lead. Plain text: the page shows it as text, never as HTML.
// Order notifications are made from the same data as the email about the same event, so both agree.

export interface Notice {
  type: NotificationType;
  /** The setting that decides about it, when it isn't the usual one of its type (./preferences.ts). null: always delivered. */
  preference?: NotificationPreferenceCategory | null;
  title: string;
  message: string;
  /** A page of this site. */
  link?: string;
  order?: { id: string; orderNumber: string };
  product?: string;
  /** Stock alerts: what the product is called and how many are left. */
  productTitle?: string;
  stockQuantity?: number;
  /** Price drops: from what to what. */
  priceDrop?: { previousPrice: number; currentPrice: number; discountPercentage: number };
  /** Order notifications: status, tracking, reason (NotificationDetails). */
  details?: NotificationDetails;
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
/** Admins manage the order on their own page. */
const forAdmin = (d: AboutOrder) => ({ link: `/admin/orders?order=${d.orderId}`, order: { id: d.orderId, orderNumber: d.orderNumber } });

/** " Tracking number: 123 (Pathao)." when the seller gave one. */
const tracking = (shipment?: Shipment) => {
  if (!shipment?.trackingNumber && !shipment?.courier) return '';
  if (!shipment.trackingNumber) return ` Courier: ${shipment.courier}.`;
  return ` Tracking number: ${shipment.trackingNumber}${shipment.courier ? ` (${shipment.courier})` : ''}.`;
};
const shipmentDetails = (shipment?: Shipment): NotificationDetails => ({ courier: shipment?.courier, trackingNumber: shipment?.trackingNumber });

// ---------- The order as a whole, for the customer ----------

export const orderNotice = (event: 'placed' | 'shipped' | 'delivered' | 'cancelled' | 'paid', d: OrderEmailData): Notice => {
  const number = `#${d.orderNumber}`;
  const texts: Record<typeof event, Pick<Notice, 'type' | 'title' | 'message'>> = {
    placed: {
      type: 'order_placed',
      title: 'Order placed successfully',
      message: `Your order ${number} for ${what(d.items)} has been placed successfully. The total is ${money(d.total)}. We’ll let you know when it’s confirmed.`,
    },
    shipped: {
      type: 'order_shipped',
      title: 'Your order has been shipped!',
      message: `Great news! Your order ${number} has been shipped and is on its way.${tracking(d.shipment)}`,
    },
    delivered: {
      type: 'order_delivered',
      title: 'Order delivered successfully',
      message: `Your order ${number} has been delivered successfully. Thank you for shopping with us!`,
    },
    cancelled: {
      type: 'order_cancelled',
      title: 'Order cancelled',
      message: `Your order ${number} was cancelled.${d.paid ? ' Our support team will contact you about your refund.' : ''}`,
    },
    paid: { type: 'payment_received', title: 'Payment successful', message: `We’ve received your payment of ${money(d.total)} for order ${number}.` },
  };
  const status = event === 'paid' ? undefined : event;
  return { ...texts[event], ...forCustomer(d), details: { status, ...(event === 'shipped' && shipmentDetails(d.shipment)) } };
};

// ---------- One seller's part, for the customer ----------

const PARCEL: Partial<Record<FulfillmentStatus, { type: NotificationType; title: string; text: string }>> = {
  confirmed: { type: 'order_confirmed', title: 'Your order has been confirmed', text: 'has been confirmed and is being prepared.' },
  processing: { type: 'order_processing', title: 'Order processing', text: 'is now being prepared for shipment.' },
  packed: { type: 'order_packed', title: 'Order packed', text: 'is packed and waiting for the courier.' },
  shipped: { type: 'order_shipped', title: 'Your order has been shipped!', text: 'has been shipped and is on its way.' },
  out_for_delivery: {
    type: 'order_out_for_delivery',
    title: 'Your order is out for delivery',
    text: 'is out for delivery. Please be available to receive your package.',
  },
  delivery_failed: {
    type: 'order_delivery_failed',
    title: 'Delivery failed',
    text: 'couldn’t be delivered. Please check that your address and phone number are right.',
  },
  delivered: { type: 'order_delivered', title: 'Order delivered successfully', text: 'has been delivered successfully. Thank you for shopping with us!' },
  cancelled: { type: 'order_cancelled', title: 'Items cancelled', text: 'was cancelled and won’t be delivered.' },
};

/** null for a status there is nothing to tell about. */
export const parcelNotice = (d: PackageEmailData): Notice | null => {
  const about = PARCEL[d.status];
  if (!about) return null;
  // The news first: the bell shows only the first two lines.
  const from = d.shopName ? `From ${d.shopName}` : 'Items';
  const shipped = d.status === 'shipped';
  return {
    type: about.type,
    title: about.title,
    message: `Your order #${d.orderNumber} ${about.text} ${from}: ${what(d.items)}.${shipped ? tracking(d.shipment) : ''}`,
    ...forCustomer(d),
    details: {
      status: d.status,
      previousStatus: d.previousStatus ?? undefined,
      ...(shipped && shipmentDetails(d.shipment)),
      ...(d.status === 'cancelled' && { reason: d.cancelReason }),
    },
  };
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
  preference: 'sellerSales',
  title: 'Payment received',
  message: `The customer’s payment for order #${d.orderNumber} has arrived.`,
  ...forSeller(d),
});

// ---------- Cancellations ----------

export const cancellationNotice = (d: Omit<CancellationEmailData, 'name'>): Notice => ({
  ...cancellationText(d),
  ...(d.to === 'seller' && { preference: 'sellerOrders' }),
  details: { reason: d.answer || d.reason },
});

const cancellationText = (d: Omit<CancellationEmailData, 'name'>): Notice => {
  const number = `#${d.orderNumber}`;
  const refund = d.refund ? money(d.refund.amount) : '';
  if (d.event === 'cancelled' && d.to === 'customer' && d.requested) {
    return {
      type: 'cancel_approved',
      title: 'Cancellation approved',
      message: `Your request to cancel ${what(d.items)} in order ${number} was approved.${d.refund ? ` A refund of ${refund} will follow.` : ''}`,
      ...forCustomer(d),
    };
  }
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
      title: 'Cancellation request declined',
      message: `Your request to cancel ${what(d.items)} in order ${number} was declined.${d.answer ? ` Reason: ${short(d.answer, 160)}` : ''}`,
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

/** The customer's own copy of their cancellation request. Only on the site: the seller answers by email too. */
export const cancelRequestSentNotice = (d: AboutOrder & { items: EmailItem[]; reason: string; shopName: string }): Notice => ({
  type: 'cancel_requested',
  title: 'Cancellation request sent',
  message: `We’ve sent your request to cancel ${what(d.items)} in order #${d.orderNumber} to ${d.shopName || BRAND}. You’ll be notified when they answer.`,
  ...forCustomer(d),
  details: { status: 'requested', reason: d.reason },
});

// ---------- Returns (docs/RETURNS.md) ----------

export interface ReturnNoticeData extends AboutOrder {
  items: EmailItem[];
  shopName: string;
  reason: string;
  /** What the seller or ShopSphere said. */
  note: string;
  /** Completed: what is sent back. */
  refund: number;
}

/** The customer asked: the seller of the package hears about it. */
export const returnRequestedNotice = (d: ReturnNoticeData, to: 'seller' | 'admin'): Notice => ({
  type: 'return_requested',
  ...(to === 'seller' ? { preference: 'sellerOrders' as const } : { preference: null }),
  title: 'Return requested',
  message: `The customer of order #${d.orderNumber} wants to return ${what(d.items)}: ${d.reason}. Please approve or reject the request.`,
  ...(to === 'seller' ? forSeller(d) : forAdmin(d)),
  details: { status: 'requested', reason: d.reason },
});

/** The customer's own copy of their request. */
export const returnSentNotice = (d: ReturnNoticeData): Notice => ({
  type: 'return_requested',
  title: 'Return request sent',
  message: `We’ve sent your request to return ${what(d.items)} from order #${d.orderNumber} to ${d.shopName || BRAND}. You’ll be notified when they answer.`,
  ...forCustomer(d),
  details: { status: 'requested', reason: d.reason },
});

export const returnAnswerNotice = (d: ReturnNoticeData, status: 'approved' | 'rejected' | 'completed' | 'refunded'): Notice => {
  const number = `#${d.orderNumber}`;
  const texts = {
    approved: {
      type: 'return_approved' as const,
      title: 'Return approved',
      message: `Your return of ${what(d.items)} from order ${number} was approved. Please send the items back unused and in their original box.${d.note ? ` ${d.shopName || BRAND}: “${short(d.note, 120)}”` : ''}`,
    },
    rejected: {
      type: 'return_rejected' as const,
      title: 'Return not accepted',
      message: `Your return of ${what(d.items)} from order ${number} wasn’t accepted.`,
    },
    completed: {
      type: 'return_completed' as const,
      title: 'Returned items received',
      message: `${d.shopName || BRAND} received ${what(d.items)} from order ${number}.${d.refund ? ` A refund of ${money(d.refund)} will follow.` : ''}`,
    },
    refunded: { type: 'payment_refunded' as const, title: 'Refund sent', message: `We’ve sent back ${money(d.refund)} for your return from order ${number}.` },
  };
  return { ...texts[status], ...forCustomer(d), details: { status: `return_${status}`, ...(status === 'rejected' && d.note && { reason: d.note }) } };
};

/** Admins: the items came back and the money has to be sent. */
export const adminReturnRefundNotice = (d: ReturnNoticeData): Notice => ({
  type: 'return_completed',
  preference: null,
  title: 'Refund to send for a return',
  message: `Returned items of order #${d.orderNumber} (${d.shopName || BRAND}) came back. ${money(d.refund)} has to be refunded to the customer.`,
  ...forAdmin(d),
  details: { status: 'return_completed' },
});

// ---------- For admins ----------
// Every active admin gets these, whatever their settings: it is their work. No customer name, address or phone:
// those are on the order's page.

export const adminNewOrderNotice = (d: AboutOrder & { items: EmailItem[]; total: number; paymentMethod: string; city: string }): Notice => ({
  type: 'new_order',
  preference: null,
  title: 'New order received',
  message: `A new order #${d.orderNumber} has been placed by a customer${d.city ? ` in ${d.city}` : ''}: ${what(d.items)}, ${money(d.total)}${d.paymentMethod === 'cod' ? ', cash on delivery' : ''}.`,
  ...forAdmin(d),
  details: { status: 'placed' },
});

export const adminCancelRequestNotice = (d: AboutOrder & { items: EmailItem[]; reason: string; shopName: string }): Notice => ({
  type: 'cancel_requested',
  preference: null,
  title: 'Cancellation requested',
  message: `A customer would like to cancel ${what(d.items)} in order #${d.orderNumber}. ${
    d.shopName ? `${d.shopName} will answer, or you can.` : 'These are ShopSphere’s own products: please answer it.'
  } Reason: ${short(d.reason, 120)}`,
  link: '/admin/cancellations?tab=requests',
  order: { id: d.orderId, orderNumber: d.orderNumber },
  details: { status: 'requested', reason: d.reason },
});

/** A new seller account waits for approval. Only the shop's name: the rest is on the sellers page. */
export const sellerAppliedNotice = (shopName: string): Notice => ({
  type: 'seller_applied',
  preference: null,
  title: 'New seller application',
  message: `${short(shopName || 'A new shop', 60)} has applied to sell on ${BRAND} and is waiting for your review.`,
  link: '/admin/sellers',
});

/** Somebody wrote through the contact form. Their message stays in the admin area. */
export const contactInquiryNotice = (p: { id: string; reference: string; category: string; subject: string }): Notice => ({
  type: 'contact_inquiry',
  preference: null,
  title: `New inquiry: ${p.category}`,
  message: `${p.reference}: “${short(p.subject, 80)}”`,
  link: `/admin/contact-inquiries?inquiry=${p.id}`,
});

export const adminPaidNotice = (d: AboutOrder & { total: number }): Notice => ({
  type: 'payment_received',
  preference: null,
  title: 'Payment confirmed',
  message: `The payment of ${money(d.total)} for order #${d.orderNumber} has been received.`,
  ...forAdmin(d),
  details: { status: 'paid' },
});

/** A delivery that didn't work: someone may have to call the customer or the courier. */
export const adminDeliveryFailedNotice = (d: AboutOrder & { shopName: string; note: string }): Notice => ({
  type: 'order_delivery_failed',
  preference: null,
  title: 'Delivery failed',
  message: `A delivery of order #${d.orderNumber}${d.shopName ? ` from ${d.shopName}` : ''} failed.${d.note ? ` Note: ${short(d.note, 160)}` : ''} It can be sent out again.`,
  ...forAdmin(d),
  details: { status: 'delivery_failed', reason: d.note || undefined },
});

// ---------- Products and the shop ----------

interface AboutProduct {
  id: string;
  title: string;
}
const productPage = ({ id }: AboutProduct) => ({ link: `/seller/products/${id}/edit`, product: id });

/** To the seller, when a product reaches its low stock limit or sells out (docs/INVENTORY_ALERTS.md). */
export const stockNotice = (p: AboutProduct, left: number): Notice => ({
  ...(left > 0
    ? {
        type: 'low_stock',
        title: 'Low stock alert',
        message: `Your ${short(p.title, 120)} has only ${left} ${left === 1 ? 'unit' : 'units'} remaining. Consider restocking soon.`,
      }
    : {
        type: 'out_of_stock',
        title: 'Product sold out',
        message: `Your ${short(p.title, 120)} is now completely out of stock. Update your inventory to make it available again.`,
      }),
  ...productPage(p),
  productTitle: p.title,
  stockQuantity: left,
});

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

export type ListingNoticeKind = 'approved' | 'rejected' | 'changes_requested' | 'in_review' | 'checking' | 'suspended';

/** Listing moderation (docs/LISTING_MODERATION.md): what happened to a seller's listing. `reason`: the admin's words. */
export const listingNotice = (p: AboutProduct, kind: ListingNoticeKind, reason = ''): Notice => {
  const name = `“${short(p.title)}”`;
  const why = reason ? ` ${short(reason.replace(/\s+/g, ' '), 250)}` : '';
  const texts: Record<ListingNoticeKind, [title: string, message: string]> = {
    approved: ['Product listing approved', `${name} passed review and is on sale now.`],
    rejected: ['Product listing rejected', `${name} was rejected.${why || ' Open it to see why; you can edit it and submit it again.'}`],
    changes_requested: ['Changes requested for your product', `${name} needs changes before it can be sold.${why}`],
    in_review: ['Product waiting for review', `${name} is being reviewed by the ${BRAND} team. It will be on sale once approved.`],
    checking: ['Product being checked', `${name} is being checked before it goes on sale. This usually takes a minute; we’ll tell you if anything needs your attention.`],
    suspended: ['Product listing suspended', `${name} was suspended and is hidden from the shop.${why}`],
  };
  const [title, message] = texts[kind];
  return { type: `listing_${kind}`, title, message, ...productPage(p) };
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

/** The first message of a conversation that the receiver hasn't read: one notification, not one per message. */
export const messageNotice = ({ from, text, link, toSeller }: { from: string; text: string; link: string; toSeller: boolean }): Notice => ({
  type: 'new_message',
  preference: toSeller ? 'sellerCustomers' : 'messages',
  title: `New message from ${short(from, 60)}`,
  message: short(text.replace(/\s+/g, ' '), 160),
  link,
});

// ---------- The account ----------

/** `shopName`: '' while the seller hasn't set the shop up. */
export const welcomeNotice = ({ seller, shopName, coupon }: { seller: boolean; shopName: string; coupon: { code: string; percent: number } | null }): Notice => ({
  type: 'welcome',
  title: shopName ? 'Your seller application is in' : seller ? 'Your seller account is ready' : `Welcome to ${BRAND}! 🎉`,
  message: [
    shopName
      ? `${shopName} is waiting for approval. Complete your store profile meanwhile: you can add products once the shop is approved.`
      : seller
        ? 'Next, set up your shop: add its name and details in Shop settings. Our team reviews it, and you can add products once it is approved.'
        : 'Welcome aboard! We’re excited to have you here. Discover amazing products, save your favourites, and enjoy a smooth shopping experience.',
    ...(coupon ? [`Your welcome coupon ${coupon.code} takes ${coupon.percent}% off your order.`] : []),
  ].join(' '),
  // A seller's tour is offered with the approval.
  link: shopName ? '/seller' : seller ? '/seller/shop' : TOUR_LINK.customer,
});

/** When the shop is approved for the first time. */
export const sellerWelcomeNotice = (): Notice => ({
  type: 'welcome',
  title: `Welcome to ${BRAND} Seller Community! 🎉`,
  message: `Congratulations on joining ${BRAND} as a seller! Let’s set up your store, add your first product, and get your business ready to welcome customers.`,
  link: TOUR_LINK.seller,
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
    preference: isMandatorySecurityEvent(event) ? null : 'securityAlerts',
    title,
    message: device
      ? `Your account was used ${where}${device.location ? `, near ${device.location}` : ''}. Not you? Change your password.`
      : event === 'sign_in_paused'
        ? text
        : `${text} Not you? Secure your account right away.`,
    link: '/account/security',
  };
};

// ---------- Account data (services/dataExports.ts) ----------

export const dataExportNotice = (ready: boolean, expiresAt?: Date): Notice => ({
  type: 'data_export',
  title: ready ? 'Your data is ready to download' : 'Your data export failed',
  message: ready
    ? `The copy of your account data is ready${expiresAt ? `. Download it before ${expiresAt.toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'Asia/Dhaka' })}` : ''}.`
    : 'We couldn’t prepare the copy of your account data. Please request a new one.',
  link: '/account/privacy',
});

// Messages from the ShopSphere team: services/adminMessages.ts (noticeOf).

// ---------- Product Q&A (docs/PRODUCT_QA.md) ----------

/** To the seller (or the admins, for ShopSphere's own products): a customer asked about a product. */
export const questionNotice = ({ title, question, link }: { title: string; question: string; link: string }): Notice => ({
  type: 'new_question',
  title: `New question about “${short(title, 50)}”`,
  message: short(question.replace(/\s+/g, ' '), 160),
  link,
});

/** To the customer who asked: their question was answered. */
export const answerNotice = ({ productId, title, by, answer }: { productId: string; title: string; by: string; answer: string }): Notice => ({
  type: 'question_answered',
  title: `${short(by, 40)} answered your question`,
  message: `“${short(title, 50)}”: ${short(answer.replace(/\s+/g, ' '), 140)}`,
  link: `/product/${productId}#questions`,
  product: productId,
});

// ---------- Saved in the cart or wishlist (docs/CUSTOMER_ALERTS.md) ----------

interface SavedProduct {
  productId: string;
  title: string;
}

const savedProduct = ({ productId, title }: SavedProduct) => ({ link: `/product/${productId}`, product: productId, productTitle: title });

export const priceDropNotice = ({ previousPrice, currentPrice, discountPercentage, ...p }: SavedProduct & NonNullable<Notice['priceDrop']>): Notice => ({
  type: 'price_drop',
  title: 'Price drop!',
  message: `Good news! ${short(p.title, 120)} is now available at ${money(currentPrice)}, down from ${money(previousPrice)} (${discountPercentage}% off). Check it out before the price changes again!`,
  ...savedProduct(p),
  priceDrop: { previousPrice, currentPrice, discountPercentage },
});

export const savedLowStockNotice = ({ stock, ...p }: SavedProduct & { stock: number }): Notice => ({
  type: 'saved_low_stock',
  title: 'Almost sold out',
  message: `Only ${stock} ${stock === 1 ? 'unit' : 'units'} of ${short(p.title, 120)} ${stock === 1 ? 'is' : 'are'} remaining! Complete your purchase before it goes out of stock.`,
  ...savedProduct(p),
  stockQuantity: stock,
});

// ---------- Refer a friend (docs/REFERRALS.md) ----------

const REFER_LINK = '/account/refer-a-friend';
const COUPONS_LINK = '/account/coupons';

interface RewardCoupon {
  code: string;
  type: 'percentage' | 'fixed';
  value: number;
  maxDiscount?: number | null;
  minPurchase: number;
  expiresAt: Date;
}
const lastDay = (c: RewardCoupon) => c.expiresAt.toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'Asia/Dhaka' });
/** "10% off, up to ৳500, on an order of ৳1,000 or more" */
const worth = (c: RewardCoupon) => `${rewardText(c)}${c.minPurchase ? `${c.maxDiscount ? ',' : ''} on an order of ${money(c.minPurchase)} or more` : ''}`;

/** `friend`: the masked address. */
export const invitationSentNotice = (friend: string): Notice => ({
  type: 'referral_invited',
  title: 'Invitation sent',
  message: `Your invitation to ${friend} is on its way. We’ll tell you when they join.`,
  link: REFER_LINK,
});

/** Without saying who: their account is their own business. */
export const friendJoinedNotice = (minPurchase: number): Notice => ({
  type: 'referral_joined',
  title: 'Your friend joined ShopSphere!',
  message: `Someone you invited has created an account. You’ll get your reward coupon once they complete their first order${minPurchase ? ` of ${money(minPurchase)} or more` : ''}.`,
  link: REFER_LINK,
});

export const referralRewardNotice = (c: RewardCoupon): Notice => ({
  type: 'referral_reward',
  title: 'You earned a referral reward! 🎉',
  message: `Your friend completed their first qualifying purchase. Thank you! Your coupon ${c.code} gives you ${worth(c)}. Use it by ${lastDay(c)}.`,
  link: COUPONS_LINK,
});

export const referralWelcomeNotice = (c: RewardCoupon): Notice => ({
  type: 'referral_welcome',
  title: 'Your referral reward is here 🎁',
  message: `You joined through a friend’s invitation, so here is an extra coupon: ${c.code} gives you ${worth(c)}. Use it by ${lastDay(c)}.`,
  link: COUPONS_LINK,
});

export const couponExpiringNotice = (c: RewardCoupon): Notice => ({
  type: 'coupon_expiring',
  title: 'Your coupon expires soon',
  message: `Your referral coupon ${c.code} (${rewardText(c)}) can be used until ${lastDay(c)}. Don’t miss it!`,
  link: COUPONS_LINK,
});

// ---------- Back in stock (docs/STOCK_NOTIFICATIONS.md) ----------

/** To a customer who asked to be told: the product can be bought again. The email says the same. */
export const backInStockNotice = ({ productId, title }: { productId: string; title: string }): Notice => ({
  type: 'back_in_stock',
  title: 'Back in stock',
  message: `“${short(title, 90)}” is available again. Order it before it sells out.`,
  link: `/product/${productId}`,
  product: productId,
});
