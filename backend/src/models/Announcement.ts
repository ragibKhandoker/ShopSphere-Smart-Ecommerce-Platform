import type { AnnouncementAudience, AnnouncementCategory } from '@shopsphere/shared';
import mongoose from 'mongoose';

// A message from the ShopSphere team to many accounts at once: an offer (promotions) or a notice about the
// site (system). Sending one puts a notification in each inbox (services/announcements.ts); this is the
// record of what was sent, by whom and to how many.

export const ANNOUNCEMENT_CATEGORIES = ['promotions', 'system'] as const satisfies readonly AnnouncementCategory[];
export const ANNOUNCEMENT_AUDIENCES = ['everyone', 'customers', 'sellers'] as const satisfies readonly AnnouncementAudience[];

const announcementSchema = new mongoose.Schema(
  {
    category: { type: String, enum: ANNOUNCEMENT_CATEGORIES, required: true, immutable: true },
    audience: { type: String, enum: ANNOUNCEMENT_AUDIENCES, required: true, immutable: true },
    title: { type: String, required: true, maxlength: 120, immutable: true },
    message: { type: String, required: true, maxlength: 400, immutable: true },
    // A page of this site, as for notifications.
    link: { type: String, match: /^\/(?!\/)/, immutable: true },
    recipients: { type: Number, default: 0, min: 0 },
    emails: { type: Number, default: 0, min: 0 },
    sentBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

announcementSchema.index({ createdAt: -1 });

export default mongoose.model('Announcement', announcementSchema);
