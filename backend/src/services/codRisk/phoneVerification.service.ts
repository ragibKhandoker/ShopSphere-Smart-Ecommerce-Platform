import type { CodRiskStatus, CodVerificationState, CodVerificationStatus } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { codRiskConfig } from '../../config/codRisk.ts';
import { isMailConfigured, sendMail } from '../../config/mailer.ts';
import CODPhoneVerification from '../../models/CODPhoneVerification.ts';
import CODRiskAssessment from '../../models/CODRiskAssessment.ts';
import Order, { PAYMENT_METHODS } from '../../models/Order.ts';
import User from '../../models/User.js';
import { generateOtp, hashOtp, safeEqualHex, sendAllowance, type SendBlock } from '../../utils/otp.ts';
import { codOrderCodeEmail, codOrderCodeSms } from '../../views/emails/authEmails.ts';
import { codApprovedNotice, CUSTOMER_MESSAGES } from '../../views/notifications/codRisk.ts';
import { tell } from '../noticeDelivery.ts';
import { maskPhone, phoneHashOf } from './codRiskDetection.service.ts';
import { alertOtpFailures, changeAssessment, refreshProfile, setOrderVerification } from './codRiskRecords.service.ts';

// What the customer does about a COD check (docs/COD_RISK.md): see what is asked, get a phone code, enter it, or
// confirm the order. Only ever about the signed-in customer's own order: someone else's answers like a missing one.
//
// Codes reuse the sign-up OTP helpers (utils/otp.ts): 6 random digits from the CSPRNG, stored only as an HMAC bound to
// this order's row, single use, with an expiry, a limit of wrong tries, a resend cooldown and an hourly cap. The code
// is never logged or returned. Too many wrong tries lock the order's codes and send it to an admin.

const MESSAGE: Record<CodVerificationState, string> = {
  none: '',
  confirmation: CUSTOMER_MESSAGES.confirmation,
  phone: CUSTOMER_MESSAGES.phone,
  review: CUSTOMER_MESSAGES.review,
  approved: CUSTOMER_MESSAGES.approved,
  rejected: CUSTOMER_MESSAGES.rejected,
};

const codeHash = (id: mongoose.Types.ObjectId, otp: string) => hashOtp(`cod:${id}`, otp);
const prepaidAvailable = () => PAYMENT_METHODS.some((m: string) => m !== 'cod');
const channel = (): 'sms' | 'email' => (codRiskConfig().smsWebhookUrl ? 'sms' : 'email');

interface OrderForCustomer {
  _id: mongoose.Types.ObjectId;
  user: mongoose.Types.ObjectId;
  orderNumber: string;
  status: string;
  shippingAddress: { phone: string };
  codVerification?: { state?: CodVerificationState; hold?: boolean; assessment?: mongoose.Types.ObjectId; confirmedAt?: Date | null };
}

/** The customer's own order, with the phone decrypted (a document, not lean, so the encryption plugin runs). */
const ownOrder = async (orderId: string, userId: string) => {
  const doc = await Order.findOne({ _id: orderId, user: userId }).select('user orderNumber status shippingAddress codVerification');
  return doc ? (doc.toObject() as unknown as OrderForCustomer) : null;
};

interface CodeRow {
  _id: mongoose.Types.ObjectId;
  otpExpiresAt: Date | null;
  attempts: number;
  totalFailures: number;
  lastSentAt: Date;
  sendCount: number;
  sendWindowStart: Date;
  verifiedAt: Date | null;
  lockedAt: Date | null;
  otpHash?: string;
  channel: 'sms' | 'email';
}

const statusOf = (order: OrderForCustomer, row: CodeRow | null, now = new Date()): CodVerificationStatus => {
  const cfg = codRiskConfig().otp;
  const state = order.status === 'cancelled' && order.codVerification?.state !== 'rejected' ? 'none' : (order.codVerification?.state ?? 'none');
  const phoneStep = state === 'phone' || state === 'review';
  const live = row?.otpExpiresAt && row.otpHash !== undefined && row.otpExpiresAt > now;
  return {
    orderId: String(order._id),
    state,
    onHold: Boolean(order.codVerification?.hold) && order.status !== 'cancelled',
    message: MESSAGE[state],
    confirmed: Boolean(order.codVerification?.confirmedAt),
    phone: {
      masked: maskPhone(order.shippingAddress.phone ?? ''),
      verified: Boolean(row?.verifiedAt),
      canVerify: phoneStep && order.status === 'placed' && !row?.verifiedAt && !row?.lockedAt,
      codeLength: cfg.codeLength,
      expiresIn: live && row?.otpExpiresAt ? Math.max(0, Math.round((row.otpExpiresAt.getTime() - now.getTime()) / 1000)) : 0,
      resendIn: row && row.sendCount > 0 ? Math.max(0, Math.ceil((row.lastSentAt.getTime() + cfg.resendCooldownMs - now.getTime()) / 1000)) : 0,
      attemptsLeft: live ? Math.max(0, cfg.maxAttempts - (row?.attempts ?? 0)) : cfg.maxAttempts,
      channel: row?.channel ?? channel(),
    },
    prepaidAvailable: prepaidAvailable(),
  };
};

const codeRow = (orderId: mongoose.Types.ObjectId) =>
  CODPhoneVerification.findOne({ order: orderId }).select('+otpHash').lean() as unknown as Promise<CodeRow | null>;

export type VerificationProblem =
  | { problem: 'not_found' }
  | { problem: 'not_required'; message: string }
  | { problem: 'unavailable' }
  | { problem: 'blocked'; block: SendBlock }
  | { problem: 'wrong'; attemptsLeft: number }
  | { problem: 'expired' }
  | { problem: 'locked' };

/** GET /orders/:orderId/verification-status */
export const verificationStatus = async (orderId: string, userId: string): Promise<CodVerificationStatus | null> => {
  const order = await ownOrder(orderId, userId);
  return order ? statusOf(order, await codeRow(order._id)) : null;
};

/** Sends the code by SMS gateway, or to the account's email address. true: delivered to the provider. */
const deliver = async (order: OrderForCustomer, otp: string, via: 'sms' | 'email') => {
  const cfg = codRiskConfig();
  const expiresInMinutes = Math.round(cfg.otp.expiryMs / 60_000);
  try {
    if (via === 'sms') {
      const res = await fetch(cfg.smsWebhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(cfg.smsWebhookToken && { Authorization: `Bearer ${cfg.smsWebhookToken}` }) },
        body: JSON.stringify({ to: order.shippingAddress.phone, message: codOrderCodeSms({ otp, expiresInMinutes, orderNumber: order.orderNumber }) }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`SMS gateway answered ${res.status}`);
      return true;
    }
    const user = (await User.findById(order.user).select('name email').lean()) as { name?: string; email?: string } | null;
    if (!user?.email) return false;
    await sendMail({
      to: user.email,
      ...codOrderCodeEmail({ name: user.name ?? '', otp, expiresInMinutes, orderNumber: order.orderNumber, phoneMasked: maskPhone(order.shippingAddress.phone) }),
    });
    return true;
  } catch (err) {
    // Never the code, the phone or the address in the log.
    console.error(`[cod-risk] code not sent by ${via}:`, (err as Error).message.split('\n')[0].slice(0, 200));
    return false;
  }
};

/** POST /orders/:orderId/verification/send-code */
export const sendVerificationCode = async (orderId: string, userId: string): Promise<{ status: CodVerificationStatus } | VerificationProblem> => {
  const order = await ownOrder(orderId, userId);
  if (!order) return { problem: 'not_found' };
  const row = await codeRow(order._id);
  const current = statusOf(order, row);
  if (!current.phone.canVerify) {
    if (row?.lockedAt) return { problem: 'locked' };
    return { problem: 'not_required', message: current.phone.verified ? 'Your phone number is already verified.' : 'This order doesn’t need a phone code.' };
  }
  const via = channel();
  if (via === 'email' && !isMailConfigured()) return { problem: 'unavailable' };

  const cfg = codRiskConfig().otp;
  const now = new Date();
  const allowance = sendAllowance(row && row.sendCount > 0 ? row : null, now, cfg);
  if (allowance.blocked) return { problem: 'blocked', block: allowance.blocked };

  const id = row?._id ?? new mongoose.Types.ObjectId();
  const otp = generateOtp();
  const fields = {
    otpHash: codeHash(id, otp),
    otpExpiresAt: new Date(now.getTime() + cfg.expiryMs),
    attempts: 0,
    lastSentAt: now,
    channel: via,
    ...allowance.counters,
  };
  // The lastSentAt condition and the unique index on order: of two requests at once, one sends.
  try {
    const saved = row
      ? await CODPhoneVerification.findOneAndUpdate({ _id: row._id, lastSentAt: row.lastSentAt, lockedAt: null, verifiedAt: null }, { $set: fields, $inc: { totalSent: 1 } })
      : await CODPhoneVerification.create({ _id: id, order: order._id, customer: order.user, phoneHash: phoneHashOf(order.shippingAddress.phone), totalSent: 1, ...fields });
    if (!saved) return { problem: 'blocked', block: { code: 'OTP_COOLDOWN', wait: cfg.resendCooldownMs } };
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return { problem: 'blocked', block: { code: 'OTP_COOLDOWN', wait: cfg.resendCooldownMs } };
    throw err;
  }

  if (!(await deliver(order, otp, via))) {
    // A code that never arrived doesn't count towards the limits and can't be used.
    const before = row ? { lastSentAt: row.lastSentAt, sendCount: row.sendCount, sendWindowStart: row.sendWindowStart } : { lastSentAt: new Date(0), sendCount: 0 };
    await CODPhoneVerification.updateOne({ _id: id, lastSentAt: now }, { $set: { ...before, otpExpiresAt: null }, $unset: { otpHash: 1 }, $inc: { totalSent: -1 } });
    return { problem: 'unavailable' };
  }
  return { status: statusOf(order, await codeRow(order._id)) };
};

const assessmentOf = (order: OrderForCustomer) =>
  CODRiskAssessment.findOne({ order: order._id }).select('order orderNumber customer riskStatus history otpFailures').lean() as unknown as Promise<{
    _id: mongoose.Types.ObjectId;
    order: mongoose.Types.ObjectId;
    orderNumber: string;
    customer: mongoose.Types.ObjectId;
    riskStatus: CodRiskStatus;
    history: unknown[];
    otpFailures: number;
  } | null>;

/** POST /orders/:orderId/verification/verify   body: { code } */
export const verifyCode = async (orderId: string, userId: string, code: string): Promise<{ status: CodVerificationStatus } | VerificationProblem> => {
  const order = await ownOrder(orderId, userId);
  if (!order) return { problem: 'not_found' };
  const row = await codeRow(order._id);
  if (!row) return { problem: 'expired' };
  if (row.lockedAt) return { problem: 'locked' };
  if (row.verifiedAt) return { problem: 'not_required', message: 'Your phone number is already verified.' };
  const now = new Date();
  if (!row.otpHash || !row.otpExpiresAt || row.otpExpiresAt <= now) return { problem: 'expired' };
  const cfg = codRiskConfig().otp;

  if (!safeEqualHex(codeHash(row._id, code), row.otpHash)) {
    // Counted atomically, so parallel guesses can't get more tries than allowed.
    const counted = await CODPhoneVerification.findOneAndUpdate(
      { _id: row._id, otpHash: row.otpHash, attempts: { $lt: cfg.maxAttempts } },
      { $inc: { attempts: 1, totalFailures: 1 } },
      { returnDocument: 'after' },
    ).lean();
    const attempts = counted?.attempts ?? cfg.maxAttempts;
    const left = Math.max(0, cfg.maxAttempts - attempts);
    const assessment = await assessmentOf(order);
    if (assessment) await CODRiskAssessment.updateOne({ _id: assessment._id }, { $inc: { otpFailures: 1 } });
    if (left > 0) return { problem: 'wrong', attemptsLeft: left };
    // Out of tries: no more codes for this order; an admin looks at it.
    await CODPhoneVerification.updateOne({ _id: row._id, lockedAt: null }, { $set: { lockedAt: now }, $unset: { otpHash: 1 } });
    if (assessment) {
      const moved = assessment.riskStatus !== 'PENDING_REVIEW' && (await changeAssessment(assessment, { riskStatus: 'PENDING_REVIEW' }, { action: 'otp_locked', previousStatus: assessment.riskStatus, newStatus: 'PENDING_REVIEW' }));
      if (moved || assessment.riskStatus === 'PENDING_REVIEW') await setOrderVerification(order._id, { state: 'review', hold: true });
      void alertOtpFailures(String(assessment._id), (counted?.totalFailures ?? row.totalFailures + 1));
      void refreshProfile(order.user);
    }
    return { problem: 'locked' };
  }

  // Single use: only the request that removes the hash wins.
  const used = await CODPhoneVerification.findOneAndUpdate(
    { _id: row._id, otpHash: row.otpHash, lockedAt: null },
    { $set: { verifiedAt: now }, $unset: { otpHash: 1 } },
  );
  if (!used) return { problem: 'expired' };

  const assessment = await assessmentOf(order);
  if (assessment) {
    await CODRiskAssessment.updateOne({ _id: assessment._id }, { $set: { phoneVerified: true } });
    // High risk: the code was what was asked, so the order goes ahead. Critical: it still waits for an admin.
    if (order.codVerification?.state === 'phone' && assessment.riskStatus === 'VERIFICATION_REQUIRED') {
      const ok = await changeAssessment(assessment, { riskStatus: 'APPROVED' }, { action: 'phone_verified', previousStatus: 'VERIFICATION_REQUIRED', newStatus: 'APPROVED' });
      if (ok) {
        await setOrderVerification(order._id, { state: 'approved', hold: false });
        void tell(order.user, `cod:${order._id}:approved`, codApprovedNotice({ orderId: String(order._id), orderNumber: order.orderNumber }));
      }
    } else {
      await changeAssessment(assessment, {}, { action: 'phone_verified', previousStatus: assessment.riskStatus, newStatus: assessment.riskStatus });
    }
  } else if (order.codVerification?.state === 'phone') {
    // No assessment was saved (it failed after checkout): the code is all that was asked.
    await setOrderVerification(order._id, { state: 'approved', hold: false });
  }
  return { status: statusOf((await ownOrder(orderId, userId)) ?? order, await codeRow(order._id)) };
};

/** POST /orders/:orderId/verification/confirm: the customer confirms the order is theirs and wanted. */
export const confirmCodOrder = async (orderId: string, userId: string): Promise<{ status: CodVerificationStatus } | VerificationProblem> => {
  const order = await ownOrder(orderId, userId);
  if (!order) return { problem: 'not_found' };
  if (order.codVerification?.state !== 'confirmation' || order.status !== 'placed') {
    return { problem: 'not_required', message: 'This order doesn’t need to be confirmed.' };
  }
  const now = new Date();
  const assessment = await assessmentOf(order);
  // Asked by an admin (the order waits): confirming releases it. Asked at checkout: it never waited.
  if (assessment?.riskStatus === 'VERIFICATION_REQUIRED') {
    await changeAssessment(assessment, { riskStatus: 'APPROVED', confirmedAt: now }, { action: 'confirmed', previousStatus: 'VERIFICATION_REQUIRED', newStatus: 'APPROVED' });
  } else if (assessment) {
    await CODRiskAssessment.updateOne({ _id: assessment._id }, { $set: { confirmedAt: now } });
  }
  await setOrderVerification(order._id, { state: 'approved', hold: false, confirmedAt: now });
  return { status: statusOf((await ownOrder(orderId, userId)) ?? order, await codeRow(order._id)) };
};

/** POST /cod-risk/analyze for a customer: what checkout would ask for. No score, no reasons. */
export const checkoutPreview = (action: 'allow' | 'confirm' | 'otp' | 'review') => {
  const verification = action === 'allow' ? 'none' : action === 'confirm' ? 'confirmation' : action === 'otp' ? 'phone' : 'review';
  return { verification, message: verification === 'none' ? null : MESSAGE[verification], prepaidAvailable: prepaidAvailable() } as const;
};
