// The contact form and the inquiries it sends to the admins (docs/LEGAL_PAGES.md).
import type { ApiOk, IsoDate } from './common.ts';

export type InquiryCategory = 'general' | 'order_support' | 'payment_issue' | 'return_refund' | 'seller_support' | 'technical_issue' | 'other';
export type InquiryStatus = 'new' | 'in_progress' | 'waiting_for_response' | 'resolved' | 'closed';

/** POST /contact */
export interface ContactRequest {
  name: string;
  email: string;
  subject: string;
  category: InquiryCategory;
  message: string;
  /** Hidden from people. Only bots fill it in. */
  website?: string;
}
/** `reference`: "CT-261224-7QK4M", to quote when asking about it again. */
export type ContactResponse = ApiOk<{ message: string; reference: string }>;

// ---------- Admin ----------

export interface InquirySummary {
  id: string;
  reference: string;
  name: string;
  email: string;
  subject: string;
  category: InquiryCategory;
  status: InquiryStatus;
  /** Sent by a signed-in user. */
  user: { id: string; name: string; role: string } | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

export interface InquiryDetails extends InquirySummary {
  message: string;
  resolvedAt: IsoDate | null;
  /** For admins only, never sent to the customer. */
  notes: { id: string; text: string; author: { id: string; name: string } | null; at: IsoDate }[];
  history: { status: InquiryStatus; by: { id: string; name: string } | null; at: IsoDate }[];
}

/** GET /admin/contact-inquiries */
export interface InquiryQuery {
  status?: InquiryStatus | 'all' | 'open';
  category?: InquiryCategory | 'all';
  search?: string;
  page?: number;
  limit?: number;
}
export type InquiryListResponse = ApiOk<{ inquiries: InquirySummary[]; total: number; page: number; pages: number; counts: Record<InquiryStatus, number> }>;
/** GET and PATCH /admin/contact-inquiries/:id, POST .../notes */
export type InquiryResponse = ApiOk<{ inquiry: InquiryDetails }>;
