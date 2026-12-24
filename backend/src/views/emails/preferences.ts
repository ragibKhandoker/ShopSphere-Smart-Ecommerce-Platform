import type { NotificationPreferenceCategory } from '@shopsphere/shared';
import { isMandatorySecurityEvent } from './accountEmails.ts';
import type { EmailTemplate } from './index.ts';

// Which setting decides about an email (docs/NOTIFICATION_PREFERENCES.md). null: always sent.

const OF_TEMPLATE: Record<EmailTemplate, NotificationPreferenceCategory | null> = {
  welcome: 'accountUpdates',
  sellerWelcome: 'accountUpdates',
  securityAlert: 'securityAlerts',
  orderConfirmation: 'orderUpdates',
  newOrder: 'sellerOrders',
  paymentConfirmation: 'paymentUpdates',
  orderShipped: 'orderUpdates',
  orderStatus: 'orderUpdates',
  packageUpdate: 'orderUpdates',
  cancellation: 'orderUpdates',
  // Their own data and the end of their account: nobody may miss these.
  dataExportRequested: null,
  dataExportReady: null,
  dataExportFailed: null,
  closureRequested: null,
  closureReminder: null,
  closureCompleted: null,
  closureCancelled: null,
  backInStock: 'backInStockAlerts',
  stockAlert: 'sellerInventory',
  priceDrop: 'priceDropAlerts',
  savedLowStock: 'wishlistUpdates',
  // To somebody without an account, who has no settings.
  referralInvitation: null,
  // The answer to something they just sent, also without an account.
  contactReceived: null,
  // Says itself what it is about.
  notice: null,
  adminMessage: null,
};

export const preferenceOfEmail = (template: EmailTemplate, data: unknown): NotificationPreferenceCategory | null => {
  const d = (data ?? {}) as { to?: string; event?: string; preference?: NotificationPreferenceCategory | null };
  if (template === 'cancellation') return d.to === 'seller' ? 'sellerOrders' : d.event === 'refunded' ? 'paymentUpdates' : 'orderUpdates';
  if (template === 'securityAlert' && isMandatorySecurityEvent(d.event)) return null;
  if (template === 'notice' || template === 'adminMessage') return d.preference ?? null;
  return OF_TEMPLATE[template] ?? null;
};
