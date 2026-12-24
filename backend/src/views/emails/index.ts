import type { EmailType } from '@shopsphere/shared';
import { securityAlertEmail, sellerWelcomeEmail, welcomeEmail } from './accountEmails.ts';
import { cancellationEmail } from './cancellationEmails.ts';
import {
  closureCancelledEmail,
  closureCompletedEmail,
  closureReminderEmail,
  closureRequestedEmail,
  dataExportFailedEmail,
  dataExportReadyEmail,
  dataExportRequestedEmail,
} from './privacyEmails.ts';
import { contactReceivedEmail } from './contactEmails.ts';
import { noticeEmail } from './noticeEmails.ts';
import { adminMessageEmail, isPromotional } from './adminMessageEmails.ts';
import { priceDropEmail, savedLowStockEmail } from './savedProductEmails.ts';
import { referralInvitationEmail } from './referralEmails.ts';
import { stockAlertEmail } from './stockAlertEmails.ts';
import { backInStockEmail } from './stockEmails.ts';
import { newOrderEmail, orderConfirmationEmail, orderShippedEmail, orderStatusEmail, packageUpdateEmail, paymentConfirmationEmail } from './orderEmails.ts';

// Every email the queue can send, by the name stored with the job. Each takes plain data and returns
// { subject, html, text }. Renaming one leaves jobs that are still waiting without a template.
export const EMAIL_TEMPLATES = {
  welcome: welcomeEmail,
  sellerWelcome: sellerWelcomeEmail,
  securityAlert: securityAlertEmail,
  orderConfirmation: orderConfirmationEmail,
  newOrder: newOrderEmail,
  paymentConfirmation: paymentConfirmationEmail,
  orderShipped: orderShippedEmail,
  orderStatus: orderStatusEmail,
  packageUpdate: packageUpdateEmail,
  cancellation: cancellationEmail,
  dataExportRequested: dataExportRequestedEmail,
  dataExportReady: dataExportReadyEmail,
  dataExportFailed: dataExportFailedEmail,
  closureRequested: closureRequestedEmail,
  closureReminder: closureReminderEmail,
  closureCompleted: closureCompletedEmail,
  closureCancelled: closureCancelledEmail,
  backInStock: backInStockEmail,
  stockAlert: stockAlertEmail,
  priceDrop: priceDropEmail,
  savedLowStock: savedLowStockEmail,
  referralInvitation: referralInvitationEmail,
  contactReceived: contactReceivedEmail,
  notice: noticeEmail,
  adminMessage: adminMessageEmail,
};

export type EmailTemplate = keyof typeof EMAIL_TEMPLATES;
export type EmailData<T extends EmailTemplate> = Parameters<(typeof EMAIL_TEMPLATES)[T]>[0];

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export const renderEmail = <T extends EmailTemplate>(template: T, data: EmailData<T>) =>
  (EMAIL_TEMPLATES[template] as (d: EmailData<T>) => RenderedEmail)(data);

/** What a template is about when its data is gone (an old job): the type it is most often. */
const TEMPLATE_TYPES: Record<EmailTemplate, EmailType> = {
  welcome: 'welcome',
  sellerWelcome: 'welcome',
  securityAlert: 'security',
  orderConfirmation: 'order_received',
  newOrder: 'seller_new_order',
  paymentConfirmation: 'payment_received',
  orderShipped: 'order_shipped',
  orderStatus: 'order_update',
  packageUpdate: 'order_update',
  cancellation: 'order_cancelled',
  dataExportRequested: 'account_data',
  dataExportReady: 'account_data',
  dataExportFailed: 'account_data',
  closureRequested: 'account_closure',
  closureReminder: 'account_closure',
  closureCompleted: 'account_closure',
  closureCancelled: 'account_closure',
  backInStock: 'back_in_stock',
  stockAlert: 'low_stock_alert',
  priceDrop: 'price_drop',
  savedLowStock: 'saved_low_stock',
  referralInvitation: 'referral',
  contactReceived: 'contact',
  notice: 'activity',
  adminMessage: 'announcement',
};

const STEP_TYPES: Partial<Record<string, EmailType>> = {
  confirmed: 'order_confirmed',
  shipped: 'order_shipped',
  delivered: 'order_delivered',
  cancelled: 'order_cancelled',
};

const CANCELLATION_TYPES: Record<string, EmailType> = {
  cancelled: 'order_cancelled',
  asked: 'cancellation_request',
  declined: 'cancellation_request',
  refunded: 'refund',
};

/** The type shown in the admins' email log, from the template and what it was sent about. */
export const emailTypeOf = (template: string, data?: unknown): EmailType => {
  const d = (data ?? {}) as { status?: string; event?: string; stock?: number; type?: string; category?: string };
  if (template === 'orderStatus' || template === 'packageUpdate') return STEP_TYPES[d.status ?? ''] ?? 'order_update';
  if (template === 'cancellation' && d.event) return CANCELLATION_TYPES[d.event] ?? 'order_cancelled';
  if (template === 'stockAlert' && d.stock === 0) return 'sold_out_alert';
  if (template === 'notice' && d.type === 'promotion') return 'promotion';
  if (template === 'notice' && d.type === 'system_update') return 'announcement';
  if (template === 'notice' && d.type?.startsWith('referral_')) return 'referral';
  if (template === 'adminMessage') return isPromotional((d.category ?? 'general') as never) ? 'promotion' : 'announcement';
  return TEMPLATE_TYPES[template as EmailTemplate] ?? 'order_update';
};
