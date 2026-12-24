import * as z from 'zod';
import { INQUIRY_CATEGORIES, INQUIRY_MESSAGE_MAX, INQUIRY_NOTE_MAX, INQUIRY_STATUSES } from '../models/ContactInquiry.ts';
import { choice, email, idInUrl, paging, personName, plainText, searchText } from './commonValidator.ts';

// The contact form and its inquiries (docs/LEGAL_PAGES.md).

const LINK = /https?:\/\/|www\./gi;
const MAX_LINKS = 3;
const linkCount = (text: string) => text.match(LINK)?.length ?? 0;

// POST /api/v1/contact
export const contactRequest = {
  body: z.strictObject({
    name: personName.refine((v) => linkCount(v) === 0, 'Please enter your name'),
    email,
    subject: plainText('Subject', 3, 150)
      .transform((v) => v.replace(/\s+/g, ' '))
      .refine((v) => linkCount(v) === 0, 'Please leave links out of the subject'),
    category: z.enum(INQUIRY_CATEGORIES, 'Choose what your message is about'),
    message: plainText('Message', 10, INQUIRY_MESSAGE_MAX).refine((v) => linkCount(v) <= MAX_LINKS, `Please use at most ${MAX_LINKS} links in your message`),
    // The hidden field: checked by the controller, which doesn't tell a bot that it was noticed.
    website: z.string().max(500).optional(),
  }),
};

// ---------- Admin ----------

const params = z.object({ id: idInUrl('Inquiry not found', 'INQUIRY_NOT_FOUND', 404) });

// GET /api/v1/admin/contact-inquiries?status=&category=&search=&page=&limit=
export const inquiriesRequest = {
  query: z.object({
    status: choice('status', ['all', 'open', ...INQUIRY_STATUSES], 'all'),
    category: choice('category', ['all', ...INQUIRY_CATEGORIES], 'all'),
    search: searchText,
    ...paging(20, 100),
  }),
};

// GET /api/v1/admin/contact-inquiries/:id
export const inquiryRequest = { params };

// PATCH /api/v1/admin/contact-inquiries/:id
export const inquiryStatusRequest = { params, body: z.strictObject({ status: z.enum(INQUIRY_STATUSES, `status must be one of: ${INQUIRY_STATUSES.join(', ')}`) }) };

// POST /api/v1/admin/contact-inquiries/:id/notes
export const inquiryNoteRequest = { params, body: z.strictObject({ text: plainText('Note', 1, INQUIRY_NOTE_MAX) }) };
