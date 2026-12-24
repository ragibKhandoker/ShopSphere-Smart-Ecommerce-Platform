import type { EmailLog, EmailLogStatus, EmailType } from '../types/email.ts';

// Words for the email log (/admin/emails).

export const EMAIL_TYPE_LABELS: Record<EmailType, string> = {
  order_received: 'Order received',
  order_confirmed: 'Order confirmed',
  order_shipped: 'Order shipped',
  order_delivered: 'Order delivered',
  order_cancelled: 'Order cancelled',
  order_update: 'Order update',
  payment_received: 'Payment receipt',
  refund: 'Refund',
  cancellation_request: 'Cancellation request',
  seller_new_order: 'New order (seller)',
  welcome: 'Welcome',
  security: 'Security alert',
  account_data: 'Account data',
  account_closure: 'Account closure',
  contact: 'Contact form',
  back_in_stock: 'Back in stock',
  low_stock_alert: 'Low stock (seller)',
  sold_out_alert: 'Sold out (seller)',
  price_drop: 'Price drop',
  saved_low_stock: 'Low stock (customer)',
  referral: 'Referral',
  activity: 'Activity',
  promotion: 'Offer',
  announcement: 'Announcement',
};

/** The four the customer gets about an order come first. */
export const EMAIL_TYPES = Object.keys(EMAIL_TYPE_LABELS) as EmailType[];

/** "sending" is shown as Processing: the worker has it right now. */
export const EMAIL_STATUS_LABELS: Record<EmailLogStatus, string> = {
  pending: 'Pending',
  sending: 'Processing',
  sent: 'Sent',
  failed: 'Failed',
};

export const EMAIL_STATUS_FILTERS: (EmailLogStatus | 'all')[] = ['all', 'sent', 'pending', 'sending', 'failed'];

/** What happened last, in a few words. */
export const deliveryNote = (log: EmailLog) => {
  if (log.status === 'sent') return log.attempts > 1 ? `Sent on try ${log.attempts}` : 'Sent on the first try';
  if (log.status === 'failed') return `Gave up after ${log.attempts} ${log.attempts === 1 ? 'try' : 'tries'}`;
  if (log.status === 'sending') return 'Being sent now';
  return log.attempts ? `Try ${log.attempts} of ${log.maxAttempts} failed, trying again` : 'Waiting to be sent';
};
