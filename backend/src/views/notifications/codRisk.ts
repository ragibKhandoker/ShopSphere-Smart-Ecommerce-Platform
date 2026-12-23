import type { CodRiskLevel } from '@shopsphere/shared';
import type { Notice } from './index.ts';

// Notifications of the COD checks (docs/COD_RISK.md). Customers get polite texts that never mention a score, a risk
// level or suspicion: only what they can do. Admins get alerts that lead to the COD risk page.

interface AboutOrder {
  orderId: string;
  orderNumber: string;
}

const toCustomer = (d: AboutOrder) => ({ link: `/my-orders/${d.orderId}`, order: { id: d.orderId, orderNumber: d.orderNumber } });

export const CUSTOMER_MESSAGES = {
  phone: 'Please verify your phone number to confirm your Cash on Delivery order.',
  confirmation: 'We need to confirm a few details before processing your COD order.',
  review: 'Your COD order is currently awaiting verification. We will update you once verification is complete.',
  approved: 'Your Cash on Delivery order has been confirmed and will be prepared for delivery.',
  rejected: 'We couldn’t confirm your Cash on Delivery order, so it has been cancelled. Nothing was charged. You are welcome to order again.',
} as const;

export const codPhoneNotice = (d: AboutOrder): Notice => ({
  type: 'cod_verification_required',
  preference: null,
  title: 'Please verify your phone number',
  message: `${CUSTOMER_MESSAGES.phone} Order #${d.orderNumber}.`,
  ...toCustomer(d),
});

export const codConfirmationNotice = (d: AboutOrder): Notice => ({
  type: 'cod_confirmation_requested',
  preference: null,
  title: 'Please confirm your order',
  message: `${CUSTOMER_MESSAGES.confirmation} Order #${d.orderNumber}.`,
  ...toCustomer(d),
});

export const codReviewNotice = (d: AboutOrder): Notice => ({
  type: 'cod_verification_required',
  preference: null,
  title: 'Your order is awaiting verification',
  message: `${CUSTOMER_MESSAGES.review} Order #${d.orderNumber}.`,
  ...toCustomer(d),
});

export const codApprovedNotice = (d: AboutOrder): Notice => ({
  type: 'cod_order_approved',
  title: 'Your order is confirmed',
  message: `${CUSTOMER_MESSAGES.approved} Order #${d.orderNumber}.`,
  ...toCustomer(d),
});

export const codRejectedNotice = (d: AboutOrder): Notice => ({
  type: 'cod_order_rejected',
  preference: null,
  title: 'We couldn’t confirm your order',
  message: `${CUSTOMER_MESSAGES.rejected} Order #${d.orderNumber}.`,
  ...toCustomer(d),
});

// ---------- Admins ----------

const toAdmin = (assessmentId: string, d?: AboutOrder) => ({
  link: `/admin/cod-risk?assessment=${assessmentId}`,
  ...(d && { order: { id: d.orderId, orderNumber: d.orderNumber } }),
});

export const adminCriticalCodNotice = (assessmentId: string, d: AboutOrder & { score: number; level: CodRiskLevel }): Notice => ({
  type: 'cod_risk_alert',
  preference: null,
  title: 'COD order held for review',
  message: `Order #${d.orderNumber} scored ${d.score}/100 (${d.level.toLowerCase()} risk) and is on hold until it is reviewed.`,
  ...toAdmin(assessmentId, d),
});

export const adminRepeatCodNotice = (assessmentId: string, d: AboutOrder & { count: number }): Notice => ({
  type: 'cod_risk_alert',
  preference: null,
  title: 'Several suspicious COD orders',
  message: `The customer of order #${d.orderNumber} placed ${d.count} high-risk COD orders in the last 24 hours.`,
  ...toAdmin(assessmentId, d),
});

export const adminOtpFailedNotice = (assessmentId: string, d: AboutOrder & { failures: number }): Notice => ({
  type: 'cod_risk_alert',
  preference: null,
  title: 'Phone verification failed',
  message: `The customer entered ${d.failures} wrong codes for order #${d.orderNumber}. The order is held for review.`,
  ...toAdmin(assessmentId, d),
});

export const adminSpikeNotice = (assessmentId: string, count: number): Notice => ({
  type: 'cod_risk_alert',
  preference: null,
  title: 'Spike in critical COD orders',
  message: `${count} COD orders reached critical risk in the last hour. Please check the COD risk queue.`,
  ...toAdmin(assessmentId),
});
