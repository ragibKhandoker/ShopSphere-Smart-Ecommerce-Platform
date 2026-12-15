import type { Announcement as Contract, AnnouncementAudience, CreateAnnouncementRequest } from '@shopsphere/shared';
import mongoose from 'mongoose';
import Announcement from '../models/Announcement.ts';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { announcementNotice } from '../views/notifications/index.ts';
import { notifyMany } from './notifications.ts';

// Announcements: one message from an admin, as a notification in the inbox of every account it is for
// (docs/NOTIFICATIONS.md). Deactivated accounts get none.

/** Accounts read at once, and written in one go. */
const BATCH = 500;

const ROLES: Record<AnnouncementAudience, string[]> = {
  everyone: ['customer', 'seller', 'admin'],
  customers: ['customer'],
  sellers: ['seller'],
};

interface Doc {
  _id: mongoose.Types.ObjectId;
  category: Contract['category'];
  audience: AnnouncementAudience;
  title: string;
  message: string;
  link?: string;
  recipients: number;
  sentBy: { name?: string } | null;
  createdAt: Date;
}

const view = (d: Doc): BeforeJson<Contract> => ({
  id: String(d._id),
  category: d.category,
  audience: d.audience,
  title: d.title,
  message: d.message,
  link: d.link ?? null,
  recipients: d.recipients,
  sentBy: d.sentBy?.name ?? 'Deleted account',
  createdAt: d.createdAt,
});

/** Saves the announcement, then sends it to its audience a batch at a time. */
export const sendAnnouncement = async (adminId: string, { category, audience, title, message, link }: Required<CreateAnnouncementRequest>) => {
  const announcement = await Announcement.create({ category, audience, title, message, link: link || undefined, sentBy: adminId });
  const key = `announcement:${announcement._id}`;
  const notice = announcementNotice({ category, title, message, link });

  let recipients = 0;
  let batch: unknown[] = [];
  const cursor = User.find({ role: { $in: ROLES[audience] }, isActive: { $ne: false } })
    .select('_id')
    .lean()
    .cursor({ batchSize: BATCH });
  for await (const user of cursor) {
    batch.push((user as { _id: unknown })._id);
    if (batch.length === BATCH) {
      recipients += (await notifyMany(batch, key, notice)).saved;
      batch = [];
    }
  }
  recipients += (await notifyMany(batch, key, notice)).saved;

  await Announcement.updateOne({ _id: announcement._id }, { $set: { recipients } });
  const admin = (await User.findById(adminId).select('name').lean()) as { name?: string } | null;
  return view({ ...(announcement.toObject() as unknown as Doc), recipients, sentBy: admin });
};

export const listAnnouncements = async ({ page, limit }: { page: number; limit: number }) => {
  const [docs, total] = await Promise.all([
    Announcement.find().sort({ createdAt: -1, _id: -1 }).skip(skipFor({ page, limit })).limit(limit).populate('sentBy', 'name').lean(),
    Announcement.countDocuments(),
  ]);
  return { announcements: (docs as unknown as Doc[]).map(view), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
};
