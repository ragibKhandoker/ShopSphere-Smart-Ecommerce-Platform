import type {
  CodPhoneVerificationInfo,
  CodReviewEvent,
  CodRiskAssessment,
  CodRiskDetails,
  CodRiskLevel,
  CodRiskQuery,
  CodRiskSummary,
  ContactAttempt,
  ContactAttemptResult,
  ContactChannel,
  CustomerCodRiskProfile,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import CODContactAttempt from '../../models/CODContactAttempt.ts';
import CODPhoneVerification from '../../models/CODPhoneVerification.ts';
import CODRiskAssessment, { OPEN_COD_STATUSES } from '../../models/CODRiskAssessment.ts';
import CustomerCODRiskProfile from '../../models/CustomerCODRiskProfile.ts';
import Order from '../../models/Order.ts';
import User from '../../models/User.js';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { betweenDays } from '../../utils/days.ts';
import { maskPhone } from './codRiskDetection.service.ts';
import { refreshProfile } from './codRiskRecords.service.ts';

// What admins see of the COD checks (docs/COD_RISK.md): the queue with its summary cards, one assessment with
// everything around it, a customer's profile, and calls logged by staff. Never a full phone number or street: the
// city and the last two digits are enough to work with.

type Id = mongoose.Types.ObjectId;
const oid = (id: string | Id) => new mongoose.Types.ObjectId(String(id));
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Person {
  _id: Id;
  name?: string;
  email?: string;
  createdAt?: Date;
}

interface AssessmentDoc {
  _id: Id;
  order: Id;
  orderNumber: string;
  orderTotal: number;
  customer: Id;
  riskScore: number;
  riskLevel: CodRiskLevel;
  riskStatus: CodRiskAssessment['riskStatus'];
  recommendedAction: CodRiskAssessment['recommendedAction'];
  signals: CodRiskAssessment['signals'];
  reasons: string[];
  breakdown: CodRiskAssessment['breakdown'];
  override?: { level: CodRiskLevel; reason: string; at: Date };
  phoneVerified: boolean;
  otpFailures: number;
  confirmationRequested: boolean;
  confirmedAt: Date | null;
  analysisCount: number;
  reviewedBy?: Id;
  reviewedAt: Date | null;
  history: { action: CodReviewEvent['action']; previousStatus: CodReviewEvent['previousStatus']; newStatus: CodReviewEvent['newStatus']; note: string; overrideLevel?: CodRiskLevel; by?: Id; at: Date }[];
  createdAt: Date;
  updatedAt: Date;
}

const peopleById = async (ids: (Id | undefined | null)[]) => {
  const wanted = [...new Set(ids.filter(Boolean).map(String))];
  if (!wanted.length) return new Map<string, Person>();
  const people = (await User.find({ _id: { $in: wanted } }).select('name email createdAt').lean()) as unknown as Person[];
  return new Map(people.map((p) => [String(p._id), p]));
};

const named = (people: Map<string, Person>, id?: Id | null) => {
  const p = id ? people.get(String(id)) : undefined;
  return p ? { id: String(p._id), name: p.name ?? '' } : null;
};

const decorate = async (docs: AssessmentDoc[]): Promise<BeforeJson<CodRiskAssessment>[]> => {
  const [people, orders] = await Promise.all([
    peopleById(docs.flatMap((d) => [d.customer, d.reviewedBy])),
    Order.find({ _id: { $in: docs.map((d) => d.order) } }).select('status').lean() as unknown as Promise<{ _id: Id; status: string }[]>,
  ]);
  const statusOf = new Map(orders.map((o) => [String(o._id), o.status]));
  return docs.map((d) => {
    const c = people.get(String(d.customer));
    return {
      id: String(d._id),
      customerId: String(d.customer),
      orderId: String(d.order),
      orderNumber: d.orderNumber,
      orderTotal: d.orderTotal,
      orderStatus: statusOf.get(String(d.order)) ?? 'deleted',
      customer: c ? { id: String(c._id), name: c.name ?? '', email: c.email ?? '' } : null,
      riskScore: d.riskScore,
      riskLevel: d.riskLevel,
      riskStatus: d.riskStatus,
      recommendedAction: d.recommendedAction,
      signals: d.signals ?? [],
      reasons: d.reasons ?? [],
      breakdown: d.breakdown,
      override: d.override ? { level: d.override.level, reason: d.override.reason, at: d.override.at } : null,
      phoneVerified: Boolean(d.phoneVerified),
      otpFailures: d.otpFailures ?? 0,
      confirmationRequested: Boolean(d.confirmationRequested),
      confirmedAt: d.confirmedAt ?? null,
      analysisCount: d.analysisCount ?? 1,
      reviewedBy: named(people, d.reviewedBy),
      reviewedAt: d.reviewedAt ?? null,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    };
  });
};

export const codRiskSummary = async (): Promise<CodRiskSummary> => {
  const [byLevel, byStatus, locked] = await Promise.all([
    CODRiskAssessment.aggregate<{ _id: CodRiskLevel; n: number }>([{ $group: { _id: '$riskLevel', n: { $sum: 1 } } }]),
    CODRiskAssessment.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$riskStatus', n: { $sum: 1 } } }]),
    CODPhoneVerification.countDocuments({ lockedAt: { $ne: null } }),
  ]);
  const level = Object.fromEntries(byLevel.map((r) => [r._id, r.n])) as Partial<Record<CodRiskLevel, number>>;
  const status = Object.fromEntries(byStatus.map((r) => [r._id, r.n])) as Record<string, number>;
  return {
    totalAssessed: byLevel.reduce((sum, r) => sum + r.n, 0),
    highRisk: level.HIGH ?? 0,
    critical: level.CRITICAL ?? 0,
    pendingReview: status.PENDING_REVIEW ?? 0,
    verificationRequired: status.VERIFICATION_REQUIRED ?? 0,
    failedVerification: locked,
    falsePositives: status.FALSE_POSITIVE ?? 0,
    rejected: status.REJECTED ?? 0,
  };
};

type ListQuery = Omit<CodRiskQuery, 'status'> & { status?: CodRiskQuery['status'] | 'open'; sort: NonNullable<CodRiskQuery['sort']>; page: number; limit: number };

export const listCodRisk = async (q: ListQuery) => {
  const filter: Record<string, unknown> = {};
  if (q.level) filter.riskLevel = q.level;
  if (q.status === 'open') filter.riskStatus = { $in: OPEN_COD_STATUSES };
  else if (q.status) filter.riskStatus = q.status;
  if (q.minScore !== undefined) filter.riskScore = { $gte: q.minScore };
  const days = betweenDays(q.from, q.to);
  if (days) filter.createdAt = days;
  if (q.search) {
    const re = new RegExp(escapeRegex(q.search), 'i');
    const people = (await User.find({ $or: [{ name: re }, { email: re }] }).select('_id').limit(100).lean()) as unknown as { _id: Id }[];
    filter.$or = [{ orderNumber: re }, { customer: { $in: people.map((p) => p._id) } }];
  }
  const sort: Record<string, 1 | -1> =
    q.sort === 'score_desc' ? { riskScore: -1, createdAt: -1 } : q.sort === 'score_asc' ? { riskScore: 1, createdAt: -1 } : q.sort === 'oldest' ? { createdAt: 1 } : { createdAt: -1 };
  const [docs, total, summary] = await Promise.all([
    CODRiskAssessment.find(filter)
      .sort({ ...sort, _id: -1 })
      .skip((q.page - 1) * q.limit)
      .limit(q.limit)
      .lean() as unknown as Promise<AssessmentDoc[]>,
    CODRiskAssessment.countDocuments(filter),
    codRiskSummary(),
  ]);
  return { assessments: await decorate(docs), total, page: q.page, pages: Math.max(1, Math.ceil(total / q.limit)), summary };
};

const contactJson = (
  c: { _id: Id; order: Id; result: ContactAttemptResult; channel: ContactChannel; note: string; by: Id; at: Date },
  people: Map<string, Person>,
  numbers: Map<string, string>,
): BeforeJson<ContactAttempt> => ({
  id: String(c._id),
  orderId: String(c.order),
  orderNumber: numbers.get(String(c.order)) ?? '',
  result: c.result,
  channel: c.channel,
  note: c.note ?? '',
  by: named(people, c.by),
  at: c.at,
});

const contactsOf = async (filter: Record<string, unknown>, limit: number) => {
  const docs = (await CODContactAttempt.find(filter).sort({ at: -1 }).limit(limit).lean()) as unknown as Parameters<typeof contactJson>[0][];
  const [people, orders] = await Promise.all([
    peopleById(docs.map((d) => d.by)),
    Order.find({ _id: { $in: docs.map((d) => d.order) } }).select('orderNumber').lean() as unknown as Promise<{ _id: Id; orderNumber: string }[]>,
  ]);
  const numbers = new Map(orders.map((o) => [String(o._id), o.orderNumber]));
  return docs.map((d) => contactJson(d, people, numbers));
};

const profileJson = (p: Record<string, unknown> & { customer: Id }, person?: Person): BeforeJson<CustomerCodRiskProfile> => ({
  customerId: String(p.customer),
  customer: person ? { id: String(person._id), name: person.name ?? '', email: person.email ?? '', memberSince: person.createdAt ?? new Date(0) } : null,
  totalCodOrders: (p.totalCodOrders as number) ?? 0,
  deliveredOrders: (p.deliveredOrders as number) ?? 0,
  customerCancellations: (p.customerCancellations as number) ?? 0,
  cancellationsLast7Days: (p.cancellationsLast7Days as number) ?? 0,
  cancellationsLast30Days: (p.cancellationsLast30Days as number) ?? 0,
  quickCancellations: (p.quickCancellations as number) ?? 0,
  failedDeliveriesCustomer: (p.failedDeliveriesCustomer as number) ?? 0,
  failedDeliveriesOther: (p.failedDeliveriesOther as number) ?? 0,
  contactAttempts: (p.contactAttempts as number) ?? 0,
  unreachableAttempts: (p.unreachableAttempts as number) ?? 0,
  answeredAttempts: (p.answeredAttempts as number) ?? 0,
  otpFailures: (p.otpFailures as number) ?? 0,
  cancellationRate: (p.cancellationRate as number) ?? 0,
  failedDeliveryRate: (p.failedDeliveryRate as number) ?? 0,
  unreachableRate: (p.unreachableRate as number) ?? 0,
  currentScore: (p.currentScore as number) ?? 0,
  currentLevel: (p.currentLevel as CodRiskLevel) ?? 'LOW',
  lastAssessedAt: (p.lastAssessedAt as Date | null) ?? null,
  reconciledAt: (p.reconciledAt as Date | null) ?? null,
});

/** One assessment with its history, the calls about its order, the customer's profile and the phone code state. */
export const codRiskDetails = async (assessmentId: string): Promise<BeforeJson<CodRiskDetails> | null> => {
  const doc = (await CODRiskAssessment.findById(assessmentId).lean()) as unknown as AssessmentDoc | null;
  if (!doc) return null;
  // A document, so the encryption plugin gives the phone back; only its last digits leave this function.
  const [[assessment], contacts, profileDoc, code, order, people] = await Promise.all([
    decorate([doc]),
    contactsOf({ order: doc.order }, 50),
    CustomerCODRiskProfile.findOne({ customer: doc.customer }).lean(),
    CODPhoneVerification.findOne({ order: doc.order }).select('totalSent totalFailures lockedAt verifiedAt lastSentAt sendCount').lean(),
    Order.findById(doc.order).select('shippingAddress'),
    peopleById([doc.customer, ...doc.history.map((h) => h.by)]),
  ]);
  const address = order?.shippingAddress as unknown as { city?: string; phone?: string } | undefined;
  const phoneVerification: BeforeJson<CodPhoneVerificationInfo> | null = code
    ? {
        sentCount: code.totalSent ?? 0,
        failedAttempts: code.totalFailures ?? 0,
        locked: Boolean(code.lockedAt),
        verifiedAt: code.verifiedAt ?? null,
        lastSentAt: code.sendCount ? code.lastSentAt : null,
      }
    : null;
  return {
    assessment,
    history: doc.history
      .map((h) => ({
        action: h.action,
        previousStatus: h.previousStatus,
        newStatus: h.newStatus,
        note: h.note ?? '',
        ...(h.overrideLevel && { overrideLevel: h.overrideLevel }),
        by: named(people, h.by),
        at: h.at,
      }))
      .reverse(),
    contactAttempts: contacts,
    profile: profileDoc ? profileJson(profileDoc as unknown as Record<string, unknown> & { customer: Id }, people.get(String(doc.customer))) : null,
    phoneVerification,
    delivery: { city: address?.city ?? '', phoneMasked: maskPhone(address?.phone ?? '') },
  };
};

/** A customer's profile (worked out again when asked to, or when there is none yet), recent assessments and calls. */
export const customerCodRisk = async (customerId: string, { reconcile = false } = {}) => {
  const customer = oid(customerId);
  const person = ((await User.findById(customer).select('name email createdAt').lean()) as unknown as Person | null) ?? undefined;
  if (!person) return null;
  let profile = await CustomerCODRiskProfile.findOne({ customer }).lean();
  if (reconcile || !profile) profile = await refreshProfile(customer);
  const [assessments, contacts] = await Promise.all([
    CODRiskAssessment.find({ customer }).sort({ createdAt: -1 }).limit(20).lean() as unknown as Promise<AssessmentDoc[]>,
    contactsOf({ customer }, 30),
  ]);
  return {
    profile: profileJson((profile ?? { customer }) as unknown as Record<string, unknown> & { customer: Id }, person),
    assessments: await decorate(assessments),
    contactAttempts: contacts,
  };
};

/** POST /admin/cod-risk/contact-attempt: only for COD orders; the order's customer is taken from the order. */
export const logContactAttempt = async (adminId: string, body: { orderId: string; result: ContactAttemptResult; channel: ContactChannel; note?: string }) => {
  const order = (await Order.findById(body.orderId).select('user paymentMethod orderNumber').lean()) as { _id: Id; user: Id; paymentMethod: string; orderNumber: string } | null;
  if (!order || order.paymentMethod !== 'cod') return null;
  const doc = await CODContactAttempt.create({ order: order._id, customer: order.user, result: body.result, channel: body.channel, note: body.note ?? '', by: oid(adminId), at: new Date() });
  // Recounted now, so the details sent back already include this call.
  await refreshProfile(order.user);
  const people = await peopleById([doc.by]);
  const contact = contactJson(doc.toObject() as unknown as Parameters<typeof contactJson>[0], people, new Map([[String(order._id), order.orderNumber]]));
  const assessment = await CODRiskAssessment.findOne({ order: order._id }).select('_id').lean();
  return { contact, assessmentId: assessment ? String(assessment._id) : null };
};
