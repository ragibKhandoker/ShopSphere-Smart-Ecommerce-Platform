// Product Q&A (docs/PRODUCT_QA.md): customers ask about a product, its seller answers in public. ShopSphere's
// own products (no seller) are answered by the ShopSphere team (admins). Everything is plain text.
import type { ApiOk, IsoDate, PaginationMeta } from './common.ts';

export type QuestionStatus = 'pending' | 'answered';
export type QuestionSort = 'newest' | 'oldest' | 'answered' | 'unanswered';
export type QuestionReportReason = 'spam' | 'offensive' | 'irrelevant' | 'misleading' | 'other';
export type QuestionReportTarget = 'question' | 'answer';

/** One question as everyone sees it on the product page. Never an email or account id. */
export interface PublicQuestion {
  id: string;
  question: string;
  /** "Rahim K." */
  askedBy: string;
  createdAt: IsoDate;
  status: QuestionStatus;
  answer: {
    text: string;
    /** The shop's name, or "ShopSphere" for its own products. */
    by: string;
    /** A verified (approved) seller, or the official store. */
    verified: boolean;
    official: boolean;
    answeredAt: IsoDate;
    /** Changed after it was first given. */
    edited: boolean;
    updatedAt: IsoDate | null;
  } | null;
  helpful: number;
  /** The signed-in visitor marked it helpful. */
  votedByMe: boolean;
  /** The signed-in visitor asked it. */
  mine: boolean;
}

/** GET /api/v1/products/:productId/questions?sort=&search=&page=&limit= */
export interface ProductQuestionQuery {
  sort?: QuestionSort;
  search?: string;
  page?: number;
  limit?: number;
}

export type ProductQuestionsResponse = ApiOk<
  PaginationMeta & {
    questions: PublicQuestion[];
    /** For the product, whatever the search: all, answered, pending. */
    counts: { all: number; answered: number; pending: number };
  }
>;

/** POST /api/v1/products/:productId/questions */
export interface AskQuestionRequest {
  question: string;
}

export type AskQuestionResponse = ApiOk<{ message: string; question: PublicQuestion }>;

/** POST /api/v1/questions/:questionId/helpful : toggles the signed-in customer's vote. */
export type HelpfulResponse = ApiOk<{ helpful: number; votedByMe: boolean }>;

/** POST /api/v1/questions/:questionId/report */
export interface ReportQuestionRequest {
  target: QuestionReportTarget;
  reason: QuestionReportReason;
  /** Optional details, at most 500 characters. */
  note?: string;
}

/** A question in the asking customer's own list (/account/questions). */
export interface MyQuestion extends PublicQuestion {
  product: { id: string | null; title: string; image: string };
  /** Taken down by a moderator: only its author still sees it. */
  hidden: boolean;
}

export type MyQuestionsResponse = ApiOk<PaginationMeta & { questions: MyQuestion[] }>;

// ---------- Seller Center and admin ----------

export type SellerQuestionFilter = 'all' | 'unanswered' | 'answered' | 'recent';

/** GET /api/v1/seller/questions?status=&product=&search=&sort=&page= */
export interface SellerQuestionQuery {
  status?: SellerQuestionFilter;
  product?: string;
  search?: string;
  sort?: 'newest' | 'oldest';
  /** One question, from a notification's link. */
  question?: string;
  page?: number;
  limit?: number;
}

export interface ManagedQuestion {
  id: string;
  question: string;
  status: QuestionStatus;
  createdAt: IsoDate;
  customer: { name: string };
  product: { id: string | null; title: string; image: string };
  answer: { text: string; answeredAt: IsoDate; edited: boolean; updatedAt: IsoDate | null } | null;
  helpful: number;
  /** Hidden by a moderator (admins see it; sellers don't get hidden questions). */
  hidden: boolean;
  answerHidden: boolean;
}

export interface QuestionStats {
  total: number;
  unanswered: number;
  answered: number;
  /** Asked in the last 7 days. */
  recent: number;
}

export type SellerQuestionsResponse = ApiOk<
  PaginationMeta & {
    questions: ManagedQuestion[];
    stats: QuestionStats;
    /** The products that have questions, for the product filter. */
    products: { id: string; title: string }[];
  }
>;

/** POST / PUT /api/v1/seller/questions/:questionId/answer (and /api/v1/admin/questions/... for ShopSphere's own). */
export interface AnswerQuestionRequest {
  answer: string;
}

export type AnswerQuestionResponse = ApiOk<{ message: string; question: ManagedQuestion }>;

export type AdminQuestionFilter = 'reported' | 'all' | 'hidden' | 'unanswered';

export interface AdminQuestionQuery {
  status?: AdminQuestionFilter;
  search?: string;
  /** One question, from a notification's link. */
  question?: string;
  page?: number;
  limit?: number;
}

export interface QuestionReportSummary {
  target: QuestionReportTarget;
  reason: QuestionReportReason;
  note: string;
  createdAt: IsoDate;
}

export interface AdminQuestion extends ManagedQuestion {
  /** The shop that answers it; null for ShopSphere's own products (answered by admins). */
  shop: string | null;
  /** Open reports, newest first. */
  reports: QuestionReportSummary[];
  moderation: { action: QuestionModerationAction; note: string; at: IsoDate }[];
}

export type AdminQuestionsResponse = ApiOk<
  PaginationMeta & { questions: AdminQuestion[]; counts: Record<AdminQuestionFilter, number> }
>;

export type QuestionModerationAction = 'hide_question' | 'restore_question' | 'hide_answer' | 'restore_answer' | 'dismiss_reports';

/** PATCH /api/v1/admin/questions/:questionId */
export interface ModerateQuestionRequest {
  action: QuestionModerationAction;
  note?: string;
}

export type ModerateQuestionResponse = ApiOk<{ message: string; question: AdminQuestion }>;
