// Fake COD order risk detection (docs/COD_RISK.md): every cash-on-delivery order gets a 0-100 risk score from the
// customer's own order history, contact attempts and failed deliveries. High risk asks the customer to verify their
// phone, critical risk holds the order for an admin. Customers never see a score: only what they have to do.
import type { ApiOk, IsoDate, PaginatedResponse } from './common.ts';

export type CodRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
/**
 * APPROVED: the order goes ahead (automatically for low / medium risk, or after verification / review).
 * VERIFICATION_REQUIRED: waiting for the customer's phone code. PENDING_REVIEW: held for an admin.
 * REJECTED: the COD order was not accepted and was cancelled. FALSE_POSITIVE: an admin found the flag wrong.
 */
export type CodRiskStatus = 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'VERIFICATION_REQUIRED' | 'FALSE_POSITIVE';
export type CodRecommendedAction = 'ALLOW' | 'ALLOW_WITH_CONFIRMATION' | 'REQUIRE_PHONE_VERIFICATION' | 'HOLD_FOR_REVIEW';
export type CodSignalCategory = 'cancellation' | 'unreachable' | 'failedDelivery' | 'frequency' | 'unverifiedPhone' | 'recentBehavior';

/** What happened when staff phoned the customer about an order. One missed call is never proof of anything. */
export type ContactAttemptResult =
  | 'ANSWERED'
  | 'NO_ANSWER'
  | 'SWITCHED_OFF'
  | 'UNREACHABLE'
  | 'INVALID_NUMBER'
  | 'WRONG_NUMBER'
  | 'CUSTOMER_REQUESTED_CALLBACK';
export type ContactChannel = 'call' | 'sms' | 'whatsapp';

/** Why a parcel couldn't be handed over. Courier, weather and other outside causes never count against the customer. */
export type DeliveryFailureReason = 'CUSTOMER_UNAVAILABLE' | 'CUSTOMER_REFUSED' | 'WRONG_ADDRESS' | 'COURIER_ISSUE' | 'WEATHER_OR_EXTERNAL_ISSUE' | 'OTHER';

export type CodReviewAction =
  | 'approve'
  | 'reject'
  | 'request_phone_verification'
  | 'request_confirmation'
  | 'false_positive'
  | 'note'
  | 'override';

/** One reason the score went up, with its points (within the category's maximum). */
export interface CodRiskSignal {
  category: CodSignalCategory;
  code: string;
  points: number;
  /** For admins: what was seen, in plain words. */
  detail: string;
}

export interface CodRiskBreakdown {
  cancellation: number;
  unreachable: number;
  failedDelivery: number;
  frequency: number;
  unverifiedPhone: number;
  recentBehavior: number;
}

/** The result of one assessment, as admins see it. */
export interface CodRiskResult {
  customerId: string;
  orderId: string | null;
  riskScore: number;
  riskLevel: CodRiskLevel;
  riskStatus: CodRiskStatus;
  signals: CodRiskSignal[];
  reasons: string[];
  recommendedAction: CodRecommendedAction;
  breakdown: CodRiskBreakdown;
}

// ---------- Customers ----------

/**
 * What the customer sees about their COD order. none: nothing to do. confirmation: please confirm the order (it goes
 * ahead anyway). phone: enter the code sent for the delivery phone. review: we are checking the order. approved /
 * rejected: the outcome of a check.
 */
export type CodVerificationState = 'none' | 'confirmation' | 'phone' | 'review' | 'approved' | 'rejected';

export interface CodVerificationStatus {
  orderId: string;
  state: CodVerificationState;
  /** The order waits: sellers can't start preparing it yet. */
  onHold: boolean;
  /** The polite sentence to show. */
  message: string;
  /** The order was confirmed by the customer (state confirmation). */
  confirmed: boolean;
  phone: {
    /** "•••• ••• •45": the last digits of the delivery phone. */
    masked: string;
    verified: boolean;
    /** A code can be asked for now (state phone, or review with stronger verification). */
    canVerify: boolean;
    codeLength: number;
    /** Seconds until the last code stops working; 0: none, or expired. */
    expiresIn: number;
    /** Seconds until another code can be sent. */
    resendIn: number;
    attemptsLeft: number;
    /** Where codes go: the phone, or the account's email address when no SMS gateway is set up. */
    channel: 'sms' | 'email';
  };
  /** Paying in advance instead: false until a payment gateway exists. */
  prepaidAvailable: boolean;
}

/** GET /orders/:orderId/verification-status, POST …/verification/confirm */
export type CodVerificationResponse = ApiOk<{ verification: CodVerificationStatus }>;

/** POST /orders/:orderId/verification/send-code */
export type CodCodeSentResponse = ApiOk<{ message: string; verification: CodVerificationStatus }>;

/** POST /orders/:orderId/verification/verify */
export interface VerifyCodPhoneRequest {
  code: string;
}

/** POST /cod-risk/analyze: what checkout would ask for, before the order is placed (no score). */
export interface AnalyzeCodRiskRequest {
  /** Customers: the saved address the order would go to. */
  addressId?: string;
  /** Customers: the total the checkout shows. */
  total?: number;
  /** Admins: assess this order again with fresh signals. */
  orderId?: string;
}

export interface CodCheckoutPreview {
  /** What will be asked after the order is placed. */
  verification: 'none' | 'confirmation' | 'phone' | 'review';
  message: string | null;
  prepaidAvailable: boolean;
}

export type AnalyzeCodRiskResponse = ApiOk<{ preview: CodCheckoutPreview } | { assessment: CodRiskAssessment }>;

// ---------- Admins ----------

export interface CodReviewEvent {
  action: CodReviewAction;
  previousStatus: CodRiskStatus;
  newStatus: CodRiskStatus;
  note: string;
  /** An override: the level the admin set. */
  overrideLevel?: CodRiskLevel;
  by: { id: string; name: string } | null;
  at: IsoDate;
}

export interface CodRiskAssessment extends CodRiskResult {
  id: string;
  orderNumber: string;
  orderTotal: number;
  orderStatus: string;
  customer: { id: string; name: string; email: string } | null;
  /** Points the admin's override replaced, if any. */
  override: { level: CodRiskLevel; reason: string; at: IsoDate } | null;
  phoneVerified: boolean;
  otpFailures: number;
  confirmationRequested: boolean;
  confirmedAt: IsoDate | null;
  /** Times this order was scored (placed, and each re-analysis). */
  analysisCount: number;
  reviewedBy: { id: string; name: string } | null;
  reviewedAt: IsoDate | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

export interface ContactAttempt {
  id: string;
  orderId: string;
  orderNumber: string;
  result: ContactAttemptResult;
  channel: ContactChannel;
  note: string;
  by: { id: string; name: string } | null;
  at: IsoDate;
}

/** The customer's history, kept up to date from their orders (reconciled at every assessment). */
export interface CustomerCodRiskProfile {
  customerId: string;
  customer: { id: string; name: string; email: string; memberSince: IsoDate } | null;
  totalCodOrders: number;
  deliveredOrders: number;
  customerCancellations: number;
  cancellationsLast7Days: number;
  cancellationsLast30Days: number;
  quickCancellations: number;
  failedDeliveriesCustomer: number;
  failedDeliveriesOther: number;
  contactAttempts: number;
  unreachableAttempts: number;
  answeredAttempts: number;
  otpFailures: number;
  /** 0-1 */
  cancellationRate: number;
  failedDeliveryRate: number;
  unreachableRate: number;
  currentScore: number;
  currentLevel: CodRiskLevel;
  lastAssessedAt: IsoDate | null;
  reconciledAt: IsoDate | null;
}

export interface CodPhoneVerificationInfo {
  sentCount: number;
  failedAttempts: number;
  locked: boolean;
  verifiedAt: IsoDate | null;
  lastSentAt: IsoDate | null;
}

export interface CodRiskDetails {
  assessment: CodRiskAssessment;
  history: CodReviewEvent[];
  contactAttempts: ContactAttempt[];
  profile: CustomerCodRiskProfile | null;
  phoneVerification: CodPhoneVerificationInfo | null;
  /** City and the last digits of the phone only. */
  delivery: { city: string; phoneMasked: string };
}

export interface CodRiskSummary {
  totalAssessed: number;
  highRisk: number;
  critical: number;
  pendingReview: number;
  verificationRequired: number;
  /** Customers who failed phone verification (locked out of codes). */
  failedVerification: number;
  falsePositives: number;
  rejected: number;
}

export interface CodRiskQuery {
  level?: CodRiskLevel;
  status?: CodRiskStatus;
  /** Order number, customer name or email. */
  search?: string;
  minScore?: number;
  from?: string;
  to?: string;
  sort?: 'newest' | 'oldest' | 'score_desc' | 'score_asc';
  page?: number;
  limit?: number;
}

/** GET /admin/cod-risk */
export type CodRiskListResponse = PaginatedResponse<'assessments', CodRiskAssessment> & { summary: CodRiskSummary };
/** GET /admin/cod-risk/:id */
export type CodRiskDetailsResponse = ApiOk<{ details: CodRiskDetails }>;

/** PATCH /admin/cod-risk/:id/review */
export interface ReviewCodRiskRequest {
  action: CodReviewAction;
  /** Needed for reject, false_positive, note and override. */
  note?: string;
  /** override: the level to set. */
  overrideLevel?: CodRiskLevel;
}
export type ReviewCodRiskResponse = ApiOk<{ message: string; details: CodRiskDetails }>;

/** POST /admin/cod-risk/contact-attempt */
export interface LogContactAttemptRequest {
  orderId: string;
  result: ContactAttemptResult;
  channel?: ContactChannel;
  note?: string;
}
export type LogContactAttemptResponse = ApiOk<{ message: string; contactAttempt: ContactAttempt; details: CodRiskDetails }>;

/** GET /admin/cod-risk/customers/:customerId, POST …/reconcile */
export type CustomerCodRiskResponse = ApiOk<{ profile: CustomerCodRiskProfile; assessments: CodRiskAssessment[]; contactAttempts: ContactAttempt[] }>;
