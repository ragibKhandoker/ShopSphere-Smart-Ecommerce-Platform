import User from '../models/User.js';
import type { Notice } from '../views/notifications/index.ts';
import { preferenceOfNotice } from '../views/notifications/preferences.ts';
import { queueEmail } from './emailService.ts';
import { wants } from './notificationPreferences.ts';
import { notify } from './notifications.ts';

/**
 * The same notice by email, for an account that wants it there. `key` names the event, as for notify(). Never
 * throws. true: queued, or not wanted; false: couldn't be saved.
 */
export const emailNotice = async (userId: unknown, key: string, notice: Notice) => {
  try {
    const preference = preferenceOfNotice(notice);
    if (!(await wants(userId, preference, 'email'))) return true;
    // A closed, blocked or deleted account gets no news.
    const person = (await User.findOne({ _id: String(userId), isActive: { $ne: false }, deletedAt: null, deletionScheduledAt: null })
      .select('name email')
      .lean()) as { _id: string; name: string; email: string } | null;
    if (!person) return true;
    const { type, title, message, link, order } = notice;
    return await queueEmail({
      key: `notice:${person._id}:${key}`,
      to: person.email,
      user: person._id,
      ...(order && { order: order.id, orderNumber: order.orderNumber }),
      template: 'notice',
      data: { name: person.name, type, preference, title, message, ...(link && { link }) },
    });
  } catch (err) {
    console.error(`[email] ${notice.type} not queued:`, (err as Error).message);
    return false;
  }
};

/** On the site and by email, each only if the account wants it there. One failing doesn't stop the other. Never throws. */
export const tell = async (userId: unknown, key: string, notice: Notice) => {
  const [onSite, byEmail] = await Promise.all([notify(userId, key, notice), emailNotice(userId, key, notice)]);
  return onSite && byEmail;
};
