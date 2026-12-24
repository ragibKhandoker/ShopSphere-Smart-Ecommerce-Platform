// The contact form and the admins' inquiries (docs/LEGAL_PAGES.md).
import type { ContactRequest, ContactResponse, InquiryListResponse, InquiryQuery, InquiryResponse, InquiryStatus } from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

export const contactApi = {
  send: (body: ContactRequest) => send<ContactResponse>('POST', '/contact', body),
};

export const adminContactApi = {
  list: (query: InquiryQuery = {}) => request<InquiryListResponse>(`/admin/contact-inquiries${toQuery(query)}`),
  get: (id: string) => request<InquiryResponse>(`/admin/contact-inquiries/${id}`),
  setStatus: (id: string, status: InquiryStatus) => send<InquiryResponse>('PATCH', `/admin/contact-inquiries/${id}`, { status }),
  addNote: (id: string, text: string) => send<InquiryResponse>('POST', `/admin/contact-inquiries/${id}/notes`, { text }),
};
