// Announcements from the ShopSphere team (/api/admin/announcements): admins only, the server checks it on
// every call. Everyone else reads them as notifications (notificationApi).
import type { AnnouncementListResponse, CreateAnnouncementRequest, CreateAnnouncementResponse } from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

export const announcementApi = {
  list: (page = 1) => request<AnnouncementListResponse>(`/admin/announcements${toQuery({ page, limit: 10 })}`),
  send: (form: CreateAnnouncementRequest) => send<CreateAnnouncementResponse>('POST', '/admin/announcements', form),
};
