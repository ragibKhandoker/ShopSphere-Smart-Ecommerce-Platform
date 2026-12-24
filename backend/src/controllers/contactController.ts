import type { ContactResponse, InquiryListResponse, InquiryResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { audit } from '../services/auditLog.ts';
import { addInquiryNote, inquiryDetails, listInquiries, newReference, setInquiryStatus, submitInquiry } from '../services/legal/inquiries.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { contactRequest, inquiriesRequest, inquiryNoteRequest, inquiryRequest, inquiryStatusRequest } from '../validators/contactValidator.ts';
import { BRAND } from '../views/emails/layout.ts';

// The contact form, and the admins' inquiries (docs/LEGAL_PAGES.md).

const user = (req: Request) => (req as Request & { user?: AuthUser }).user ?? null;
const notFound = (res: Response) => fail(res, 404, 'INQUIRY_NOT_FOUND', 'Inquiry not found');

const MESSAGE = `Thank you for contacting ${BRAND}. Your message has been submitted successfully.`;

// POST /api/v1/contact   (signed in or not)
export const postContact = async (req: Request, res: Reply<ContactResponse>) => {
  const { website, ...form } = validated(req, contactRequest).body;
  // Only a bot fills in the hidden field. It gets the usual answer, and nothing is saved.
  if (website?.trim()) return res.status(201).json({ success: true, message: MESSAGE, reference: newReference() });
  const { reference } = await submitInquiry(form, user(req));
  res.status(201).json({ success: true, message: MESSAGE, reference });
};

// GET /api/v1/admin/contact-inquiries
export const getInquiries = async (req: Request, res: Reply<InquiryListResponse>) => {
  res.json({ success: true, ...(await listInquiries(validated(req, inquiriesRequest).query)) });
};

// GET /api/v1/admin/contact-inquiries/:id
export const getInquiry = async (req: Request, res: Reply<InquiryResponse>) => {
  const inquiry = await inquiryDetails(validated(req, inquiryRequest).params.id);
  if (!inquiry) return notFound(res);
  res.json({ success: true, inquiry });
};

// PATCH /api/v1/admin/contact-inquiries/:id   body: { status }
export const patchInquiry = async (req: Request, res: Reply<InquiryResponse>) => {
  const { params, body } = validated(req, inquiryStatusRequest);
  const { changed, inquiry } = await setInquiryStatus(user(req)!.id, params.id, body.status);
  if (!inquiry) return notFound(res);
  // The reference only: who wrote and what stays out of the audit log.
  if (changed) audit(req, { action: 'contact_inquiry.updated', category: 'business', description: `Inquiry ${inquiry.reference} set to ${body.status.replaceAll('_', ' ')}`, resourceType: 'contact_inquiry', resourceId: params.id, metadata: { status: body.status } });
  res.json({ success: true, inquiry });
};

// POST /api/v1/admin/contact-inquiries/:id/notes   body: { text }
export const postInquiryNote = async (req: Request, res: Reply<InquiryResponse>) => {
  const { params, body } = validated(req, inquiryNoteRequest);
  const inquiry = await addInquiryNote(user(req)!.id, params.id, body.text);
  if (!inquiry) return notFound(res);
  res.status(201).json({ success: true, inquiry });
};
