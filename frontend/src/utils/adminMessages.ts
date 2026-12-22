// Labels and small helpers of Admin Messages (docs/ADMIN_MESSAGES.md), shared by the admin pages and the
// recipient's page.
import type {
  AdminMessage,
  AdminMessageStatus,
  DeliveryStatus,
  MessageAudience,
  MessageCategory,
  MessageRole,
  MessageSegment,
  SaveMessageRequest,
} from '../types/adminMessage.ts';
import { safeHref } from './messageFormat.ts';

export type EditableCategory = SaveMessageRequest['category'];

export const CATEGORY_LABELS: Record<MessageCategory, string> = {
  general: 'General announcement',
  promotional: 'Promotional offer',
  discount: 'Discount / coupon',
  product_update: 'Product update',
  order_update: 'Order update',
  payment: 'Payment update',
  maintenance: 'System maintenance',
  security: 'Security notice',
  important: 'Important notice',
  promotions: 'Promotion',
  system: 'System update',
};

/** Which notification setting decides who gets it, as the recipient's settings page names it. */
export const CATEGORY_SETTING: Record<MessageCategory, string> = {
  general: 'Account updates',
  promotional: 'Promotional offers',
  discount: 'Promotional offers',
  product_update: 'Account updates',
  order_update: 'Order updates',
  payment: 'Payment updates',
  maintenance: 'Account updates',
  security: 'Security alerts',
  important: 'Account updates',
  promotions: 'Promotional offers',
  system: 'Account updates',
};

export const EDITABLE_CATEGORIES = Object.keys(CATEGORY_LABELS).filter((c) => c !== 'promotions' && c !== 'system') as EditableCategory[];

export const isPromotional = (c: MessageCategory) => c === 'promotional' || c === 'discount' || c === 'promotions';

export const STATUS_LABELS: Record<AdminMessageStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  sending: 'Sending',
  sent: 'Sent',
  partially_failed: 'Partially failed',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export const STATUS_TABS = ['all', 'draft', 'scheduled', 'sending', 'sent', 'partially_failed', 'failed', 'cancelled'] as const;

export const DELIVERY_LABELS: Record<DeliveryStatus, string> = {
  pending: 'Pending',
  queued: 'In email queue',
  sent: 'Sent',
  skipped: 'Skipped',
  failed: 'Failed',
};

export const ROLE_LABELS: Record<MessageRole, string> = { customer: 'Customers', seller: 'Sellers', admin: 'Admins' };

export const SEGMENT_LABELS: Record<MessageSegment, { label: string; hint: string }> = {
  customers_active: { label: 'Active customers', hint: 'Signed in or visited in the last 30 days' },
  customers_inactive: { label: 'Inactive customers', hint: 'Not seen for 30 days or more' },
  customers_with_orders: { label: 'Customers with orders', hint: 'Placed at least one order' },
  customers_without_orders: { label: 'Customers without orders', hint: 'Never placed an order' },
  customers_recent_buyers: { label: 'Recent buyers', hint: 'Ordered in the last 30 days (not cancelled)' },
  sellers_approved: { label: 'Approved sellers', hint: 'Shops that may sell' },
};

/** Things that may still change: nothing was sent. */
export const isEditable = (s: AdminMessageStatus) => s === 'draft' || s === 'scheduled' || s === 'cancelled';
export const isDispatched = (s: AdminMessageStatus) => s === 'sent' || s === 'partially_failed' || s === 'failed';

/** "All customers", "3 selected accounts": the same words as the server uses. */
export const audienceText = (a: MessageAudience, picked = a.userIds?.length ?? 0) => {
  switch (a.type) {
    case 'all':
      return 'All customers and sellers';
    case 'roles': {
      const names = (a.roles ?? []).map((r) => ROLE_LABELS[r].toLowerCase());
      if (!names.length) return 'No role chosen';
      return `All ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}`;
    }
    case 'segment':
      return a.segment ? SEGMENT_LABELS[a.segment].label : 'No group chosen';
    case 'users':
      return `${picked} selected ${picked === 1 ? 'account' : 'accounts'}`;
  }
};

const DHAKA = 'Asia/Dhaka';

/** "22 Dec 2026, 6:30 pm" in Bangladesh time. */
export const dhakaTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: DHAKA, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });

/** An ISO time as a datetime-local value ("2026-12-20T18:30") in Bangladesh time (UTC+6, no daylight saving). */
export const toDhakaInput = (iso?: string | null) => {
  const time = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(time) ? '' : new Date(time + 6 * 3_600_000).toISOString().slice(0, 16);
};

/** A datetime-local value read as Bangladesh time, as an ISO time with its offset; null when empty or invalid. */
export const fromDhakaInput = (value: string) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? `${value}:00+06:00` : null);

/** Accounts above this get a second warning before sending. */
export const LARGE_AUDIENCE = 500;

export const TITLE_MAX = 120;
export const SUBJECT_MAX = 150;
export const CONTENT_MAX = 5000;
export const MAX_PICKED = 500;

export interface MessageForm {
  title: string;
  subject: string;
  content: string;
  category: EditableCategory;
  inApp: boolean;
  email: boolean;
  audienceType: MessageAudience['type'];
  roles: MessageRole[];
  segment: MessageSegment | '';
  users: { id: string; name: string; email: string; role: MessageRole }[];
  withCta: boolean;
  ctaLabel: string;
  ctaLink: string;
}

export const EMPTY_FORM: MessageForm = {
  title: '',
  subject: '',
  content: '',
  category: 'general',
  inApp: true,
  email: false,
  audienceType: 'all',
  roles: ['customer'],
  segment: '',
  users: [],
  withCta: false,
  ctaLabel: '',
  ctaLink: '',
};

export const formOf = (m: AdminMessage): MessageForm => ({
  title: m.title,
  subject: m.subject === m.title ? '' : m.subject,
  content: m.content,
  category: m.category === 'promotions' ? 'promotional' : m.category === 'system' ? 'general' : m.category,
  inApp: m.channels.inApp,
  email: m.channels.email,
  audienceType: m.audience.type,
  roles: m.audience.roles?.length ? m.audience.roles : ['customer'],
  segment: m.audience.segment ?? '',
  users: m.selectedUsers,
  withCta: Boolean(m.cta),
  ctaLabel: m.cta?.label ?? '',
  ctaLink: m.cta?.link ?? '',
});

export const audienceOf = (f: MessageForm): MessageAudience => {
  switch (f.audienceType) {
    case 'roles':
      return { type: 'roles', roles: f.roles };
    case 'segment':
      return { type: 'segment', segment: f.segment || undefined };
    case 'users':
      return { type: 'users', userIds: f.users.map((u) => u.id) };
    default:
      return { type: 'all' };
  }
};

export const requestOf = (f: MessageForm): SaveMessageRequest => ({
  title: f.title.trim(),
  ...(f.subject.trim() && { subject: f.subject.trim() }),
  content: f.content.trim(),
  category: f.category,
  channels: { inApp: f.inApp, email: f.email },
  audience: audienceOf(f),
  cta: f.withCta ? { label: f.ctaLabel.trim(), link: f.ctaLink.trim() } : null,
});

export type FormErrors = Partial<Record<'title' | 'subject' | 'content' | 'channels' | 'audience' | 'ctaLabel' | 'ctaLink' | 'scheduledAt', string>>;

const MARKUP = /[<>{}$]/;

/** The same rules as the server, so most mistakes show before saving. */
export const checkForm = (f: MessageForm): FormErrors => {
  const e: FormErrors = {};
  const title = f.title.trim();
  if (!title) e.title = 'Title is required';
  else if (title.length < 3 || title.length > TITLE_MAX) e.title = `Title must be 3–${TITLE_MAX} characters`;
  else if (MARKUP.test(title)) e.title = 'Title contains invalid characters';
  if (f.subject.length > SUBJECT_MAX) e.subject = `Email subject must be at most ${SUBJECT_MAX} characters`;
  else if (MARKUP.test(f.subject)) e.subject = 'Email subject contains invalid characters';
  const content = f.content.trim();
  if (!content) e.content = 'The message is required';
  else if (content.length < 10 || content.length > CONTENT_MAX) e.content = `The message must be 10–${CONTENT_MAX} characters`;
  if (!f.inApp && !f.email) e.channels = 'Choose in-app, email or both';
  if (f.audienceType === 'roles' && !f.roles.length) e.audience = 'Choose one or more roles';
  if (f.audienceType === 'segment' && !f.segment) e.audience = 'Choose a group';
  if (f.audienceType === 'users' && !f.users.length) e.audience = 'Pick one or more accounts';
  if (f.withCta) {
    const label = f.ctaLabel.trim();
    if (label.length < 2 || label.length > 40) e.ctaLabel = 'Button text must be 2–40 characters';
    else if (MARKUP.test(label)) e.ctaLabel = 'Button text contains invalid characters';
    if (!safeHref(f.ctaLink.trim())) e.ctaLink = 'A page of this site (like /shop) or an https:// address';
  }
  return e;
};

/** Server field names to the form's. */
export const errorsFromServer = (fields: Partial<Record<string, string>>): FormErrors => {
  const e: FormErrors = {};
  for (const [key, message] of Object.entries(fields)) {
    if (!message) continue;
    if (key === 'title' || key === 'subject' || key === 'content' || key === 'scheduledAt') e[key] = message;
    else if (key.startsWith('channels')) e.channels = message;
    else if (key.startsWith('audience')) e.audience = message;
    else if (key === 'cta.label') e.ctaLabel = message;
    else if (key.startsWith('cta')) e.ctaLink = message;
  }
  return e;
};
