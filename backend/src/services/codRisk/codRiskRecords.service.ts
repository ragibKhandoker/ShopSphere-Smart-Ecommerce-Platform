import type { CodReviewAction, CodRiskLevel, CodRiskStatus, CodVerificationState } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { codRiskConfig, type CodAction } from '../../config/codRisk.ts';
import CODContactAttempt from '../../models/CODContactAttempt.ts';
import CODPhoneVerification from '../../models/CODPhoneVerification.ts';
import CODRiskAssessment, { OPEN_COD_STATUSES } from '../../models/CODRiskAssessment.ts';
import CustomerCODRiskProfile from '../../models/CustomerCODRiskProfile.ts';
import Order from '../../models/Order.ts';
import {
  adminCriticalCodNotice,
  adminOtpFailedNotice,
  adminRepeatCodNotice,
  adminSpikeNotice,
  codApprovedNotice,
  codConfirmationNotice,
  codPhoneNotice,
  codRejectedNotice,
  codReviewNotice,
} from '../../views/notifications/codRisk.ts';
import { cancelAsAdmin } from '../cancellations.ts';
import { tell } from '../noticeDelivery.ts';
import { notifyMany } from '../notifications.ts';
import { admins } from '../orderNotifications.ts';
import { actionOf, assessCodRisk, loadRiskSignals, recommendedOf, statusOf, type CodAssessmentResult, type OrderToAssess } from './codRiskDetection.service.ts';

// What the COD checks remember and decide (docs/COD_RISK.md): the assessment of each order, the hold on the order,
// the customer's profile, reviews by admins and the notifications. The scoring itself is in codRiskDetection.service.ts.

type Id = mongoose.Types.ObjectId | string;
const oid = (id: Id) => new mongoose.Types.ObjectId(String(id));
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** What the order carries: the customer's step, and whether sellers have to wait. */
export interface CodVerificationFields {
  state: CodVerificationState;
  hold: boolean;
}

/** The state of an order for a fresh decision. */
export const fieldsForAction = (action: CodAction): CodVerificationFields => {
  switch (action) {
    case 'confirm':
      return { state: 'confirmation', hold: false };
    case 'otp':
      return { state: 'phone', hold: true };
    case 'review':
      return { state: 'review', hold: true };
    default:
      return { state: 'none', hold: false };
  }
};

// ---------- At checkout ----------

/**
 * Scores an order that is about to be placed. Never throws: a COD check that can't run must not stop anyone from
 * shopping, so the order then goes ahead normally and the problem is logged.
 */
export const assessForCheckout = async (input: OrderToAssess): Promise<CodAssessmentResult | null> => {
  if (!codRiskConfig().enabled) return null;
  try {
    return await assessCodRisk(input);
  } catch (err) {
    console.error('[cod-risk] assessment failed, order goes ahead:', (err as Error).message);
    return null;
  }
};

interface PlacedOrder {
  _id: mongoose.Types.ObjectId;
  orderNumber: string;
  total: number;
  user: Id;
}

/** Saves the assessment of an order that was just placed, then the profile, the customer's notice and admin alerts. Never throws. */
export const recordCheckoutAssessment = async (order: PlacedOrder, result: CodAssessmentResult) => {
  try {
    const fields = fieldsForAction(result.action);
    let assessment;
    try {
      assessment = await CODRiskAssessment.create({
        order: order._id,
        orderNumber: order.orderNumber,
        orderTotal: order.total,
        customer: oid(order.user),
        riskScore: result.riskScore,
        riskLevel: result.riskLevel,
        computedLevel: result.riskLevel,
        riskStatus: result.riskStatus,
        recommendedAction: result.recommendedAction,
        signals: result.signals,
        reasons: result.reasons,
        breakdown: result.breakdown,
        phoneHash: result.phoneHash,
        addressHash: result.addressHash,
        confirmationRequested: result.action === 'confirm',
      });
    } catch (err) {
      // The same order twice (a retried request): the first one stands.
      if ((err as { code?: number }).code === 11000) return;
      throw err;
    }
    await Order.updateOne({ _id: order._id }, { $set: { 'codVerification.assessment': assessment._id } });
    void refreshProfile(order.user, result);
    const about = { orderId: String(order._id), orderNumber: order.orderNumber };
    if (fields.state === 'phone') void tell(order.user, `cod:${order._id}:phone`, codPhoneNotice(about));
    if (fields.state === 'confirmation') void tell(order.user, `cod:${order._id}:confirmation`, codConfirmationNotice(about));
    if (fields.state === 'review') void tell(order.user, `cod:${order._id}:review`, codReviewNotice(about));
    void alertAdmins(String(assessment._id));
  } catch (err) {
    console.error('[cod-risk] assessment not saved:', (err as Error).message);
  }
};

// ---------- The customer's profile ----------

/**
 * Works every number of the profile out again from the orders, calls and phone codes themselves. `latest`: the score
 * just computed; otherwise the customer's newest assessment gives the current score.
 */
const recountProfile = async (customerId: Id, latest?: Pick<CodAssessmentResult, 'riskScore' | 'riskLevel'>) => {
  const customer = oid(customerId);
  // The phone and address don't matter for the history counts.
  const [s, newest, contacts] = await Promise.all([
    loadRiskSignals({ customerId: customer, phone: '', address: { street: '', city: '' }, total: 0, at: new Date(Date.now() + 1000) }),
    latest ? null : CODRiskAssessment.findOne({ customer }).sort({ createdAt: -1 }).select('riskScore riskLevel createdAt').lean(),
    CODContactAttempt.countDocuments({ customer }),
  ]);
  const otpFailures = (await CODPhoneVerification.find({ customer }).select('totalFailures').lean()).reduce((sum, c) => sum + (c.totalFailures ?? 0), 0);
  const attempts = s.deliveredOrders + s.failedDeliveriesCustomer + s.failedDeliveriesUnknown;
  const calls = s.contactsUnreachable + s.contactsBadNumber + s.contactsReached;
  const now = new Date();
  const score = latest?.riskScore ?? newest?.riskScore ?? 0;
  const level = (latest?.riskLevel ?? newest?.riskLevel ?? 'LOW') as CodRiskLevel;
  return CustomerCODRiskProfile.findOneAndUpdate(
    { customer },
    {
      $set: {
        totalCodOrders: s.previousOrders,
        deliveredOrders: s.deliveredOrders,
        customerCancellations: s.customerCancellations,
        cancellationsLast7Days: s.cancellationsLast7Days,
        cancellationsLast30Days: s.cancellationsLast30Days,
        quickCancellations: s.quickCancellations,
        failedDeliveriesCustomer: s.failedDeliveriesCustomer,
        failedDeliveriesOther: s.failedDeliveriesOther,
        contactAttempts: contacts,
        unreachableAttempts: s.contactsUnreachable + s.contactsBadNumber,
        answeredAttempts: s.contactsReached,
        otpFailures,
        cancellationRate: s.previousOrders ? Math.min(1, s.customerCancellations / s.previousOrders) : 0,
        failedDeliveryRate: attempts ? (s.failedDeliveriesCustomer + s.failedDeliveriesUnknown) / attempts : 0,
        unreachableRate: calls ? (s.contactsUnreachable + s.contactsBadNumber) / calls : 0,
        currentScore: score,
        currentLevel: level,
        reconciledAt: now,
        ...((latest || newest) && { lastAssessedAt: latest ? now : newest?.createdAt }),
      },
    },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
  ).lean();
};

/** recountProfile that never throws (it also runs in the background): null when it couldn't be saved. */
export const refreshProfile = async (customerId: Id, latest?: Pick<CodAssessmentResult, 'riskScore' | 'riskLevel'>) => {
  try {
    return await recountProfile(customerId, latest);
  } catch (err) {
    console.error('[cod-risk] profile not recounted:', (err as Error).message);
    return null;
  }
};

// ---------- Admin alerts ----------

const sendToAdmins = async (key: string, notice: Parameters<typeof notifyMany>[2]) => {
  const ids = await admins();
  if (ids.length) await notifyMany(ids, key, notice);
};

/** Marks an alert as sent; false when it was sent already (also by a request at the same moment). */
const claimAlert = async (assessmentId: string, alert: string) =>
  (await CODRiskAssessment.updateOne({ _id: assessmentId, alertsSent: { $ne: alert } }, { $push: { alertsSent: alert } })).modifiedCount === 1;

/** Critical orders, repeated suspicious orders of one customer, spikes. Each alert once. Never throws. */
export const alertAdmins = async (assessmentId: string) => {
  try {
    const cfg = codRiskConfig();
    const a = await CODRiskAssessment.findById(assessmentId).select('order orderNumber customer riskScore riskLevel createdAt').lean();
    if (!a) return;
    const about = { orderId: String(a.order), orderNumber: a.orderNumber };
    if (a.riskLevel === 'CRITICAL' && (await claimAlert(assessmentId, 'critical'))) {
      await sendToAdmins(`cod-alert:critical:${a.order}`, adminCriticalCodNotice(assessmentId, { ...about, score: a.riskScore, level: a.riskLevel }));
    }
    if (a.riskLevel === 'HIGH' || a.riskLevel === 'CRITICAL') {
      const since = new Date(Date.now() - DAY);
      const count = await CODRiskAssessment.countDocuments({ customer: a.customer, riskLevel: { $in: ['HIGH', 'CRITICAL'] }, createdAt: { $gte: since } });
      if (count >= cfg.alertRepeatCount && (await claimAlert(assessmentId, 'repeat'))) {
        const day = new Date().toISOString().slice(0, 10);
        await sendToAdmins(`cod-alert:repeat:${a.customer}:${day}`, adminRepeatCodNotice(assessmentId, { ...about, count }));
      }
    }
    if (a.riskLevel === 'CRITICAL') {
      const count = await CODRiskAssessment.countDocuments({ riskLevel: 'CRITICAL', createdAt: { $gte: new Date(Date.now() - HOUR) } });
      if (count >= cfg.alertSpikeCount) {
        // One alert per hour, whichever order crossed the line.
        const hour = new Date().toISOString().slice(0, 13);
        await sendToAdmins(`cod-alert:spike:${hour}`, adminSpikeNotice(assessmentId, count));
      }
    }
  } catch (err) {
    console.error('[cod-risk] admin alert not sent:', (err as Error).message);
  }
};

export const alertOtpFailures = async (assessmentId: string, failures: number) => {
  try {
    const a = await CODRiskAssessment.findById(assessmentId).select('order orderNumber').lean();
    if (!a || !(await claimAlert(assessmentId, 'otp'))) return;
    await sendToAdmins(`cod-alert:otp:${a.order}`, adminOtpFailedNotice(assessmentId, { orderId: String(a.order), orderNumber: a.orderNumber, failures }));
  } catch (err) {
    console.error('[cod-risk] admin alert not sent:', (err as Error).message);
  }
};

// ---------- Changing the state ----------

/** Sets the order's COD state. Only while the order isn't cancelled; moves the revision, so a seller's step read before is retried. */
export const setOrderVerification = async (orderId: Id, fields: Partial<CodVerificationFields> & { confirmedAt?: Date | null }) => {
  const set = Object.fromEntries(Object.entries(fields).map(([k, v]) => [`codVerification.${k}`, v]));
  const { modifiedCount } = await Order.updateOne(
    { _id: orderId, status: { $ne: 'cancelled' } },
    { $set: { ...set, 'codVerification.updatedAt': new Date() }, $inc: { revision: 1 } },
  );
  return modifiedCount === 1;
};

interface HistoryEntry {
  action: CodReviewAction | 'phone_verified' | 'otp_locked' | 'confirmed' | 'reanalyzed';
  previousStatus: CodRiskStatus;
  newStatus: CodRiskStatus;
  note?: string;
  overrideLevel?: CodRiskLevel;
  by?: Id;
}

/**
 * Changes an assessment only while it still has the status (and history) it had when read: two admins, or an admin
 * and the customer's code, can't both win. Returns false when it changed meanwhile.
 */
export const changeAssessment = async (
  current: { _id: Id; riskStatus: CodRiskStatus; history?: unknown[] },
  set: Record<string, unknown>,
  entry: HistoryEntry,
) => {
  const at = new Date();
  const { modifiedCount } = await CODRiskAssessment.updateOne(
    { _id: current._id, riskStatus: current.riskStatus, history: { $size: current.history?.length ?? 0 } },
    {
      $set: set,
      $push: { history: { ...entry, note: entry.note ?? '', ...(entry.by && { by: oid(entry.by) }), at } },
    },
  );
  return modifiedCount === 1;
};

export type ReviewProblem = { problem: 'not_found' } | { problem: 'conflict'; message: string };

const ORDER_GONE = 'This order is already cancelled, so its COD check can’t be changed. A note can still be added.';
const CHANGED = 'This COD check was just changed by someone else. Please reload it.';

/** What an admin decides about an assessment (PATCH /admin/cod-risk/:id/review). */
export const reviewAssessment = async (
  assessmentId: string,
  adminId: string,
  { action, note = '', overrideLevel }: { action: CodReviewAction; note?: string; overrideLevel?: CodRiskLevel },
): Promise<{ ok: true; message: string } | ReviewProblem> => {
  const a = await CODRiskAssessment.findById(assessmentId).select('order orderNumber customer riskStatus riskLevel history confirmationRequested').lean();
  if (!a) return { problem: 'not_found' };
  const order = await Order.findById(a.order).select('status codVerification').lean();
  if (!order) return { problem: 'not_found' };
  const about = { orderId: String(a.order), orderNumber: a.orderNumber };
  const wasWaiting = Boolean(order.codVerification?.hold) || OPEN_COD_STATUSES.includes(a.riskStatus);
  const orderOpen = order.status !== 'cancelled';
  const reviewed = { reviewedBy: oid(adminId), reviewedAt: new Date() };
  const entry = (newStatus: CodRiskStatus, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({ action, previousStatus: a.riskStatus, newStatus, note, by: adminId, ...extra });

  if (action === 'note') {
    return (await changeAssessment(a, {}, entry(a.riskStatus))) ? { ok: true, message: 'Note added' } : { problem: 'conflict', message: CHANGED };
  }
  if (!orderOpen && action !== 'false_positive') return { problem: 'conflict', message: ORDER_GONE };
  // Holding, asking or rejecting only makes sense before anything was sent.
  if (order.status !== 'placed' && action !== 'false_positive') {
    return { problem: 'conflict', message: `This order is already ${order.status}, so its COD check can only be marked as a false positive or noted.` };
  }

  switch (action) {
    case 'approve':
    case 'false_positive': {
      const status: CodRiskStatus = action === 'approve' ? 'APPROVED' : 'FALSE_POSITIVE';
      if (a.riskStatus === status) return { problem: 'conflict', message: `This COD check is already ${status === 'APPROVED' ? 'approved' : 'marked as a false positive'}.` };
      if (!(await changeAssessment(a, { riskStatus: status, ...reviewed }, entry(status)))) return { problem: 'conflict', message: CHANGED };
      if (orderOpen) await setOrderVerification(a.order, { state: wasWaiting ? 'approved' : 'none', hold: false });
      if (orderOpen && wasWaiting) void tell(a.customer, `cod:${a.order}:approved`, codApprovedNotice(about));
      void refreshProfile(a.customer);
      return { ok: true, message: action === 'approve' ? 'COD order approved' : 'Marked as a false positive and released' };
    }
    case 'reject': {
      if (a.riskStatus === 'REJECTED') return { problem: 'conflict', message: 'This COD check is already rejected.' };
      if (!(await changeAssessment(a, { riskStatus: 'REJECTED', ...reviewed }, entry('REJECTED')))) return { problem: 'conflict', message: CHANGED };
      await setOrderVerification(a.order, { state: 'rejected', hold: true });
      // Cancelled like any admin cancellation: stock, coupon and campaign units come back, the customer is told why.
      const cancelled = await cancelAsAdmin(adminId, String(a.order), {
        reason: 'payment_issue',
        description: 'The cash on delivery order could not be confirmed.',
        requestId: `cod-reject-${a._id}`,
      });
      if ('problem' in cancelled) {
        console.error('[cod-risk] rejected order not cancelled:', cancelled.problem === 'refused' ? cancelled.message : 'not found');
      }
      void tell(a.customer, `cod:${a.order}:rejected`, codRejectedNotice(about));
      void refreshProfile(a.customer);
      return { ok: true, message: 'COD order rejected and cancelled' };
    }
    case 'request_phone_verification': {
      const fresh = { riskStatus: 'VERIFICATION_REQUIRED' as const, phoneVerified: false, ...reviewed };
      if (!(await changeAssessment(a, fresh, entry('VERIFICATION_REQUIRED')))) return { problem: 'conflict', message: CHANGED };
      // A new round: earlier codes and a lock-out from before no longer apply.
      await CODPhoneVerification.updateOne({ order: a.order }, { $set: { lockedAt: null, verifiedAt: null, attempts: 0, otpExpiresAt: null }, $unset: { otpHash: 1 } });
      await setOrderVerification(a.order, { state: 'phone', hold: true });
      void tell(a.customer, `cod:${a.order}:phone:${a.history.length + 1}`, codPhoneNotice(about));
      return { ok: true, message: 'Phone verification requested from the customer' };
    }
    case 'request_confirmation': {
      const fresh = { riskStatus: 'VERIFICATION_REQUIRED' as const, confirmationRequested: true, confirmedAt: null, ...reviewed };
      if (!(await changeAssessment(a, fresh, entry('VERIFICATION_REQUIRED')))) return { problem: 'conflict', message: CHANGED };
      await setOrderVerification(a.order, { state: 'confirmation', hold: true, confirmedAt: null });
      void tell(a.customer, `cod:${a.order}:confirmation:${a.history.length + 1}`, codConfirmationNotice(about));
      return { ok: true, message: 'Confirmation requested from the customer' };
    }
    case 'override': {
      const level = overrideLevel as CodRiskLevel;
      const act = actionOf(level);
      const status = statusOf(act);
      const fields = fieldsForAction(act);
      const set = {
        riskLevel: level,
        riskStatus: status,
        recommendedAction: recommendedOf(act),
        override: { level, reason: note, at: new Date() },
        confirmationRequested: act === 'confirm',
        ...reviewed,
      };
      if (!(await changeAssessment(a, set, entry(status, { overrideLevel: level })))) return { problem: 'conflict', message: CHANGED };
      await setOrderVerification(a.order, fields.state === 'none' && wasWaiting ? { state: 'approved', hold: false } : fields);
      if (fields.state === 'phone') void tell(a.customer, `cod:${a.order}:phone:${a.history.length + 1}`, codPhoneNotice(about));
      if (fields.state === 'review' && !wasWaiting) void tell(a.customer, `cod:${a.order}:review`, codReviewNotice(about));
      if (fields.state === 'confirmation') void tell(a.customer, `cod:${a.order}:confirmation:${a.history.length + 1}`, codConfirmationNotice(about));
      if (!fields.hold && wasWaiting) void tell(a.customer, `cod:${a.order}:approved`, codApprovedNotice(about));
      void refreshProfile(a.customer);
      return { ok: true, message: `Risk level set to ${level.toLowerCase()}` };
    }
    default:
      return { problem: 'conflict', message: 'Unknown action' };
  }
};

/**
 * Scores an order again with what is known now (new calls, failed deliveries). The score, signals and reasons are
 * updated; the status only moves when nobody decided yet and the new level asks for more than before.
 */
export const reanalyzeOrder = async (orderId: string, adminId: string): Promise<{ assessmentId: string } | ReviewProblem> => {
  const order = await Order.findById(orderId).select('user orderNumber total shippingAddress createdAt status codVerification paymentMethod');
  if (!order || order.paymentMethod !== 'cod') return { problem: 'not_found' };
  const address = order.shippingAddress as unknown as { phone: string; street: string; city: string; postalCode: string };
  const result = await assessCodRisk({ orderId: order._id, customerId: order.user, phone: address.phone, address, total: order.total, at: new Date() });
  const existing = await CODRiskAssessment.findOne({ order: order._id }).select('riskStatus history reviewedBy override riskLevel').lean();
  if (!existing) {
    await recordCheckoutAssessment({ _id: order._id, orderNumber: order.orderNumber, total: order.total, user: order.user }, result);
    const created = await CODRiskAssessment.findOne({ order: order._id }).select('_id').lean();
    if (!created) return { problem: 'conflict', message: 'The assessment could not be saved. Please try again.' };
    if (order.status !== 'cancelled' && !order.codVerification?.state) await setOrderVerification(order._id, fieldsForAction(result.action));
    return { assessmentId: String(created._id) };
  }
  const rank: Record<CodRiskLevel, number> = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };
  // An override stays until an admin changes it; a decided check keeps its decision.
  const level = existing.override ? existing.riskLevel : result.riskLevel;
  const undecided = !existing.reviewedBy && existing.riskStatus === 'APPROVED';
  const stricter = rank[level] > rank[existing.riskLevel] && (result.action === 'otp' || result.action === 'review');
  const moveStatus = undecided && stricter && order.status === 'placed';
  const status = moveStatus ? result.riskStatus : existing.riskStatus;
  const set = {
    riskScore: result.riskScore,
    computedLevel: result.riskLevel,
    riskLevel: level,
    signals: result.signals,
    reasons: result.reasons,
    breakdown: result.breakdown,
    ...(moveStatus && { riskStatus: status, recommendedAction: result.recommendedAction }),
  };
  const ok = await changeAssessment(existing, set, { action: 'reanalyzed', previousStatus: existing.riskStatus, newStatus: status, by: adminId });
  if (!ok) return { problem: 'conflict', message: CHANGED };
  await CODRiskAssessment.updateOne({ _id: existing._id }, { $inc: { analysisCount: 1 } });
  if (moveStatus) {
    await setOrderVerification(order._id, fieldsForAction(result.action));
    const about = { orderId: String(order._id), orderNumber: order.orderNumber };
    if (result.action === 'otp') void tell(order.user, `cod:${order._id}:phone`, codPhoneNotice(about));
    if (result.action === 'review') void tell(order.user, `cod:${order._id}:review`, codReviewNotice(about));
  }
  void refreshProfile(order.user, result);
  void alertAdmins(String(existing._id));
  return { assessmentId: String(existing._id) };
};
