import type {
  AnalyzeCodRiskResponse,
  CodCodeSentResponse,
  CodRiskDetailsResponse,
  CodRiskListResponse,
  CodVerificationResponse,
  CustomerCodRiskResponse,
  LogContactAttemptResponse,
  ReviewCodRiskResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { codRiskConfig } from '../config/codRisk.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import User from '../models/User.js';
import { audit } from '../services/auditLog.ts';
import { codRiskDetails, customerCodRisk, listCodRisk, logContactAttempt } from '../services/codRisk/codRiskAdmin.service.ts';
import { assessCodRisk } from '../services/codRisk/codRiskDetection.service.ts';
import { reanalyzeOrder, reviewAssessment } from '../services/codRisk/codRiskRecords.service.ts';
import {
  checkoutPreview,
  confirmCodOrder,
  sendVerificationCode,
  verificationStatus,
  verifyCode,
  type VerificationProblem,
} from '../services/codRisk/phoneVerification.service.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import { waitMessage } from '../utils/otp.ts';
import {
  analyzeCodRiskRequest,
  codRiskRequest,
  codVerificationRequest,
  customerCodRiskRequest,
  listCodRiskRequest,
  logContactAttemptRequest,
  reviewCodRiskRequest,
  verifyCodPhoneRequest,
} from '../validators/codRiskValidator.ts';

// Fake COD order risk detection (docs/COD_RISK.md). Customers: what checkout will ask, and the phone code or
// confirmation of their own orders (never a score). Admins: the risk queue, reviews, calls, customer profiles.
// Scores, levels and statuses are always worked out on the server; nothing a client sends about them is trusted.

type Viewer = { id: string; role: 'customer' | 'seller' | 'admin' };
const viewer = (req: Request) => (req as Request & { user: Viewer }).user;
const notFound = (res: Response) => fail(res, 404, 'COD_RISK_NOT_FOUND', 'COD risk assessment not found');
const orderNotFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'Order not found');

// ---------- Customers ----------

const verificationProblem = (res: Response, p: VerificationProblem) => {
  switch (p.problem) {
    case 'not_found':
      return orderNotFound(res);
    case 'not_required':
      return fail(res, 409, 'COD_VERIFICATION_NOT_REQUIRED', p.message);
    case 'unavailable':
      return fail(res, 503, 'COD_VERIFICATION_UNAVAILABLE', 'We couldn’t send a code right now. Please try again in a few minutes.');
    case 'blocked': {
      const retryAfter = Math.ceil(p.block.wait / 1000);
      res.set('Retry-After', String(retryAfter));
      return fail(res, 429, p.block.code, waitMessage(p.block).replace('for this email', 'for this order'), { retryAfter });
    }
    case 'wrong':
      return fail(res, 400, 'OTP_INVALID', `That code isn’t right. ${p.attemptsLeft} ${p.attemptsLeft === 1 ? 'try' : 'tries'} left.`, { attemptsLeft: p.attemptsLeft });
    case 'expired':
      return fail(res, 400, 'OTP_EXPIRED', 'This code has expired. Please ask for a new one.');
    case 'locked':
      return fail(res, 423, 'OTP_LOCKED', 'Too many wrong codes. Our team will contact you to confirm the order.', { attemptsLeft: 0 });
  }
};

// GET /api/v1/orders/:orderId/verification-status   (the customer's own order)
export const getVerificationStatus = async (req: Request, res: Reply<CodVerificationResponse>) => {
  const { orderId } = validated(req, codVerificationRequest).params;
  const verification = await verificationStatus(orderId, viewer(req).id);
  if (!verification) return orderNotFound(res);
  res.json({ success: true, verification });
};

// POST /api/v1/orders/:orderId/verification/send-code
export const sendCode = async (req: Request, res: Reply<CodCodeSentResponse>) => {
  const { orderId } = validated(req, codVerificationRequest).params;
  const result = await sendVerificationCode(orderId, viewer(req).id);
  if ('problem' in result) return verificationProblem(res, result);
  const where = result.status.phone.channel === 'sms' ? `by SMS to ${result.status.phone.masked}` : 'to your account’s email address';
  res.json({ success: true, message: `We sent a 6-digit code ${where}.`, verification: result.status });
};

// POST /api/v1/orders/:orderId/verification/verify   body: { code }
export const verifyPhone = async (req: Request, res: Reply<CodVerificationResponse>) => {
  const { params, body } = validated(req, verifyCodPhoneRequest);
  const result = await verifyCode(params.orderId, viewer(req).id, body.code);
  if ('problem' in result) return verificationProblem(res, result);
  res.json({ success: true, verification: result.status });
};

// POST /api/v1/orders/:orderId/verification/confirm
export const confirmOrder = async (req: Request, res: Reply<CodVerificationResponse>) => {
  const { orderId } = validated(req, codVerificationRequest).params;
  const result = await confirmCodOrder(orderId, viewer(req).id);
  if ('problem' in result) return verificationProblem(res, result);
  res.json({ success: true, verification: result.status });
};

// POST /api/v1/cod-risk/analyze
//   customers: { addressId, total? } -> what checkout will ask for (no score, no reasons)
//   admins:    { orderId }           -> the order scored again with what is known now
export const analyzeCodRisk = async (req: Request, res: Reply<AnalyzeCodRiskResponse>) => {
  const { body } = validated(req, analyzeCodRiskRequest);
  const user = viewer(req);
  if (body.orderId) {
    if (user.role !== 'admin') return fail(res, 403, 'FORBIDDEN', 'Only admins can analyse an order again');
    const result = await reanalyzeOrder(body.orderId, user.id);
    if ('problem' in result) return result.problem === 'not_found' ? orderNotFound(res) : fail(res, 409, 'COD_REVIEW_CONFLICT', result.message);
    const details = await codRiskDetails(result.assessmentId);
    if (!details) return notFound(res);
    audit(req, {
      action: 'cod_risk.reanalyzed',
      category: 'business',
      description: `COD risk of order ${details.assessment.orderNumber} analysed again`,
      resourceType: 'order',
      resourceId: body.orderId,
      metadata: { orderNumber: details.assessment.orderNumber, riskScore: details.assessment.riskScore, riskLevel: details.assessment.riskLevel },
    });
    return res.json({ success: true, assessment: details.assessment });
  }
  if (!codRiskConfig().enabled) return res.json({ success: true, preview: checkoutPreview('allow') });
  const account = await User.findById(user.id).select('addresses');
  const address = (account?.addresses as unknown as mongoose.Types.DocumentArray<Record<string, string>> | undefined)?.id(body.addressId ?? '');
  if (!address) return validationError(res, { addressId: 'Please choose one of your saved addresses' });
  const result = await assessCodRisk({ customerId: user.id, phone: address.phone, address: { street: address.street, city: address.city, postalCode: address.postalCode }, total: body.total ?? 0 });
  // Only what will be asked: no score, no reasons.
  res.json({ success: true, preview: checkoutPreview(result.action) });
};

// ---------- Admins ----------

// GET /api/v1/admin/cod-risk
export const listAssessments = async (req: Request, res: Reply<CodRiskListResponse>) => {
  const { query } = validated(req, listCodRiskRequest);
  res.json({ success: true, ...(await listCodRisk(query)) });
};

// GET /api/v1/admin/cod-risk/:id
export const getAssessment = async (req: Request, res: Reply<CodRiskDetailsResponse>) => {
  const { id } = validated(req, codRiskRequest).params;
  const details = await codRiskDetails(id);
  if (!details) return notFound(res);
  res.json({ success: true, details });
};

// PATCH /api/v1/admin/cod-risk/:id/review   body: { action, note?, overrideLevel? }
export const reviewCodRisk = async (req: Request, res: Reply<ReviewCodRiskResponse>) => {
  const { params, body } = validated(req, reviewCodRiskRequest);
  const result = await reviewAssessment(params.id, viewer(req).id, body);
  if ('problem' in result) return result.problem === 'not_found' ? notFound(res) : fail(res, 409, 'COD_REVIEW_CONFLICT', result.message);
  const details = await codRiskDetails(params.id);
  if (!details) return notFound(res);
  // The note stays in the assessment's history; the audit log keeps what was decided.
  audit(req, {
    action: 'cod_risk.reviewed',
    category: 'business',
    description: `COD risk of order ${details.assessment.orderNumber}: ${body.action.replaceAll('_', ' ')}`,
    resourceType: 'order',
    resourceId: details.assessment.orderId ?? undefined,
    metadata: {
      orderNumber: details.assessment.orderNumber,
      action: body.action,
      riskStatus: details.assessment.riskStatus,
      riskLevel: details.assessment.riskLevel,
      ...(body.overrideLevel && { overrideLevel: body.overrideLevel }),
    },
  });
  res.json({ success: true, message: result.message, details });
};

// POST /api/v1/admin/cod-risk/contact-attempt   body: { orderId, result, channel?, note? }
export const addContactAttempt = async (req: Request, res: Reply<LogContactAttemptResponse>) => {
  const { body } = validated(req, logContactAttemptRequest);
  const logged = await logContactAttempt(viewer(req).id, body);
  if (!logged) return fail(res, 404, 'NOT_FOUND', 'COD order not found');
  if (!logged.assessmentId) return fail(res, 404, 'COD_RISK_NOT_FOUND', 'This order has no COD risk assessment');
  const details = await codRiskDetails(logged.assessmentId);
  if (!details) return notFound(res);
  audit(req, {
    action: 'cod_risk.contact_logged',
    category: 'business',
    description: `Call about order ${logged.contact.orderNumber}: ${body.result.toLowerCase().replaceAll('_', ' ')}`,
    resourceType: 'order',
    resourceId: body.orderId,
    metadata: { orderNumber: logged.contact.orderNumber, result: body.result, channel: body.channel },
  });
  res.status(201).json({ success: true, message: 'Contact attempt logged', contactAttempt: logged.contact, details });
};

// GET /api/v1/admin/cod-risk/customers/:customerId
export const getCustomerProfile = async (req: Request, res: Reply<CustomerCodRiskResponse>) => {
  const { customerId } = validated(req, customerCodRiskRequest).params;
  const data = await customerCodRisk(customerId);
  if (!data) return fail(res, 404, 'NOT_FOUND', 'Customer not found');
  res.json({ success: true, ...data });
};

// POST /api/v1/admin/cod-risk/customers/:customerId/reconcile: every number worked out again from the orders.
export const reconcileCustomer = async (req: Request, res: Reply<CustomerCodRiskResponse>) => {
  const { customerId } = validated(req, customerCodRiskRequest).params;
  const data = await customerCodRisk(customerId, { reconcile: true });
  if (!data) return fail(res, 404, 'NOT_FOUND', 'Customer not found');
  audit(req, {
    action: 'cod_risk.reconciled',
    category: 'business',
    description: 'COD risk profile of a customer reconciled',
    resourceType: 'user',
    resourceId: customerId,
    metadata: { currentScore: data.profile.currentScore, currentLevel: data.profile.currentLevel },
  });
  res.json({ success: true, ...data });
};
