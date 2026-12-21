import type { NotificationType, PushPayload } from '@shopsphere/shared';

// What a push notification says (services/pushNotifications.ts). It can be read on a locked screen, so it holds no
// personal details: the title and text of the notification, which never have addresses or phone numbers, and for
// these kinds only that there is something new.
const PRIVATE: ReadonlySet<NotificationType> = new Set(['security_alert', 'new_message', 'data_export', 'profile_updated', 'email_verified']);
const PRIVATE_TEXT: Partial<Record<NotificationType, string>> = {
  new_message: 'You have a new message. Open ShopSphere to read it.',
};

/** Pages of this site only: no other site, no protocol tricks, nothing a browser would read differently. */
const SAFE_PATH = /^\/(?![/\\])[A-Za-z0-9\-._~/?=&%#+:@,]*$/;
export const safePath = (link: string | null | undefined, fallback = '/account/notifications') =>
  link && link.length <= 300 && SAFE_PATH.test(link) ? link : fallback;

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

interface Saved {
  _id: unknown;
  type: NotificationType;
  title: string;
  message: string;
  link?: string | null;
  order?: unknown;
  product?: unknown;
}

export const pushPayloadOf = (n: Saved): PushPayload => ({
  notificationId: String(n._id),
  type: n.type,
  title: cut(n.title, 80),
  body: PRIVATE.has(n.type) ? (PRIVATE_TEXT[n.type] ?? 'Open ShopSphere to see the details.') : cut(n.message, 180),
  url: safePath(n.link),
  entityId: n.order ? String(n.order) : n.product ? String(n.product) : '',
});
