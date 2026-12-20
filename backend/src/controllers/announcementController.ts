import type { AnnouncementListResponse, CreateAnnouncementResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { listAnnouncements, sendAnnouncement } from '../services/announcements.ts';
import type { Reply } from '../utils/apiResponse.ts';
import { createAnnouncementRequest, listAnnouncementsRequest } from '../validators/announcementValidator.ts';

// Announcements from the ShopSphere team, for admins (/api/admin/announcements). Customers and sellers read
// them as notifications (/api/notifications, categories "promotions" and "system").

const adminId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

// GET /api/admin/announcements?page=&limit=
export const getAnnouncements = async (req: Request, res: Reply<AnnouncementListResponse>) => {
  res.json({ success: true, ...(await listAnnouncements(validated(req, listAnnouncementsRequest).query)) });
};

// POST /api/admin/announcements   body: { category, audience, title, message, link?, email? }
export const createAnnouncement = async (req: Request, res: Reply<CreateAnnouncementResponse>) => {
  const { body } = validated(req, createAnnouncementRequest);
  const announcement = await sendAnnouncement(adminId(req), body);
  const people = `${announcement.recipients} ${announcement.recipients === 1 ? 'account' : 'accounts'}`;
  res.status(201).json({ success: true, message: `Announcement sent to ${people}${body.email ? `, and by email to ${announcement.emails}` : ''}`, announcement });
};
