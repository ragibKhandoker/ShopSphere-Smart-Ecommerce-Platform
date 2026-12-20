import type { Announcement as Contract, AnnouncementAudience, CreateAnnouncementRequest } from '@shopsphere/shared';
import mongoose from 'mongoose';
import Announcement from '../models/Announcement.ts';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { announcementNotice, type Notice } from '../views/notifications/index.ts';
import { preferenceOfNotice } from '../views/notifications/preferences.ts';
import { queueEmail } from './emailService.ts';
import { wanting } from './notificationPreferences.ts';
import { notifyMany } from './notifications.ts';

// Announcements: one message from an admin, as a notification in the inbox of every account it is for
// (docs/NOTIFICATIONS.md), and by email if the admin chose that. Deactivated accounts get none, and everybody's
// settings decide: an offer only reaches accounts that asked for offers, on each channel by itself.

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
  emails?: number;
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
  emails: d.emails ?? 0,
  sentBy: d.sentBy?.name ?? 'Deleted account',
  createdAt: d.createdAt,
});

interface Reader {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  isEmailVerified?: boolean;
  deletedAt?: Date | null;
  deletionScheduledAt?: Date | null;
}

/** Emails saved at the same time. */
const AT_ONCE = 20;

/** To those who want it by email, at an address they confirmed. Returns how many were queued. */
const emailReaders = async (readers: Reader[], key: string, notice: Notice) => {
  const preference = preferenceOfNotice(notice)!;
  const open = readers.filter((r) => r.isEmailVerified && !r.deletedAt && !r.deletionScheduledAt);
  const wanted = await wanting(open.map((r) => r._id), preference, 'email');
  const toMail = open.filter((r) => wanted.has(String(r._id)));
  const { type, title, message, link } = notice;
  let queued = 0;
  for (let i = 0; i < toMail.length; i += AT_ONCE) {
    const saved = await Promise.all(
      toMail.slice(i, i + AT_ONCE).map(({ _id, name, email }) =>
        queueEmail({
          key: `${key}:${_id}`,
          to: email,
          user: _id,
          template: 'notice',
          data: { name, type, preference, title, message, ...(link && { link }) },
          bulk: true,
          wanted: true,
        }),
      ),
    );
    queued += saved.filter(Boolean).length;
  }
  return queued;
};

/** Saves the announcement, then sends it to its audience a batch at a time. */
export const sendAnnouncement = async (adminId: string, { category, audience, title, message, link, email }: Required<CreateAnnouncementRequest>) => {
  const announcement = await Announcement.create({ category, audience, title, message, link: link || undefined, sentBy: adminId });
  const key = `announcement:${announcement._id}`;
  const notice = announcementNotice({ category, title, message, link });

  let recipients = 0;
  let emails = 0;
  let batch: Reader[] = [];
  const send = async () => {
    recipients += (await notifyMany(batch.map((r) => r._id), key, notice)).saved;
    try {
      if (email) emails += await emailReaders(batch, key, notice);
    } catch (err) {
      // The notifications are out already, and stay.
      console.error('[announcements] emails not queued:', (err as Error).message);
    }
    batch = [];
  };
  const cursor = User.find({ role: { $in: ROLES[audience] }, isActive: { $ne: false } })
    .select('name email isEmailVerified deletedAt deletionScheduledAt')
    .lean()
    .cursor({ batchSize: BATCH });
  for await (const user of cursor) {
    batch.push(user as unknown as Reader);
    if (batch.length === BATCH) await send();
  }
  await send();

  await Announcement.updateOne({ _id: announcement._id }, { $set: { recipients, emails } });
  const admin = (await User.findById(adminId).select('name').lean()) as { name?: string } | null;
  return view({ ...(announcement.toObject() as unknown as Doc), recipients, emails, sentBy: admin });
};

export const listAnnouncements = async ({ page, limit }: { page: number; limit: number }) => {
  const [docs, total] = await Promise.all([
    Announcement.find().sort({ createdAt: -1, _id: -1 }).skip(skipFor({ page, limit })).limit(limit).populate('sentBy', 'name').lean(),
    Announcement.countDocuments(),
  ]);
  return { announcements: (docs as unknown as Doc[]).map(view), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
};
