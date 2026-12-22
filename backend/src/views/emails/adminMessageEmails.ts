import type { MessageCategory, NotificationPreferenceCategory } from '@shopsphere/shared';
import { snippet, toEmailHtml, toPlainText } from '../../utils/messageFormat.ts';
import { BRAND, button, escapeHtml, firstName, heading, layout, paragraph, secondaryButton, siteUrl, textFooter, textLink, VIOLET } from './layout.ts';
import { SETTINGS_PATH } from './noticeEmails.ts';

// An admin message by email (docs/ADMIN_MESSAGES.md). One email per recipient, to their own address only: nobody
// sees who else got it. The content keeps its little formatting (utils/messageFormat.ts), escaped throughout.

export interface AdminMessageEmailData {
  messageId: string;
  /** The account it goes to: its delivery record is updated when the mail server answers. */
  userId: string;
  name: string;
  category: MessageCategory;
  /** The setting that decides about it (Promotional offers, Account updates, …). */
  preference: NotificationPreferenceCategory | null;
  title: string;
  subject: string;
  content: string;
  cta?: { label: string; link: string } | null;
}

export const CATEGORY_LABELS: Record<MessageCategory, string> = {
  general: 'General announcement',
  promotional: 'Promotional offer',
  discount: 'Discount and coupon',
  product_update: 'Product update',
  order_update: 'Order update',
  payment: 'Payment information',
  maintenance: 'Maintenance notice',
  security: 'Security announcement',
  important: 'Important notice',
  promotions: 'Promotion',
  system: 'System update',
};

export const isPromotional = (c: MessageCategory) => c === 'promotional' || c === 'discount' || c === 'promotions';

export const adminMessageEmail = ({ messageId, name, category, title, subject, content, cta }: AdminMessageEmailData) => {
  const hello = `Hello ${firstName(name)},`;
  const site = siteUrl();
  const promo = isPromotional(category);
  const reason = promo ? `you asked for offers from ${BRAND}` : `you have a ${BRAND} account and chose to get this kind of news by email`;
  const stop = promo ? 'Unsubscribe from offers' : 'Choose which emails you get';
  const onSite = `/messages/${messageId}`;
  const ctaHtml = cta ? (cta.link.startsWith('/') ? button(cta.label, cta.link) : secondaryButton(cta.label, cta.link).replace('margin:-12px 0 24px', 'margin:0 0 24px')) : '';
  return {
    subject: subject || title,
    html: layout({
      preheader: snippet(content, 120),
      hasCode: false,
      reason,
      body: [
        `<p style="margin:0 0 8px;font-size:12px;font-weight:700;letter-spacing:0.6px;text-transform:uppercase;color:${VIOLET};">${escapeHtml(CATEGORY_LABELS[category])}</p>`,
        heading(title),
        paragraph(escapeHtml(hello)),
        toEmailHtml(content, site),
        ctaHtml,
        ...(site
          ? [
              paragraph(`<a href="${escapeHtml(site + onSite)}" style="font-size:13px;color:#64748B;">View this message on ${BRAND}</a>`),
              paragraph(`<a href="${escapeHtml(site + SETTINGS_PATH)}" style="font-size:13px;color:#64748B;">${stop}</a>`),
            ]
          : []),
      ].join('\n'),
    }),
    text: [
      hello,
      '',
      title,
      '',
      toPlainText(content, site),
      '',
      ...(cta ? (cta.link.startsWith('/') ? textLink(cta.label, cta.link) : [`${cta.label}: ${cta.link}`, '']) : []),
      ...textLink(`View this message on ${BRAND}`, onSite),
      ...textLink(stop, SETTINGS_PATH),
      `You received this email because ${reason}.`,
      '',
      ...textFooter(),
    ].join('\n'),
  };
};
