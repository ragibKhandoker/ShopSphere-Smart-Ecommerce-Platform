import type { NotificationPreferenceCategory, NotificationType } from '@shopsphere/shared';
import { BRAND, button, escapeHtml, firstName, heading, layout, paragraph, siteUrl, textFooter, textLink } from './layout.ts';

// A notification as an email: the same title, text and link. For news without an email of its own (reviews,
// questions, messages, product changes, payments to sellers) and for announcements.

/** Where people choose what they get. Every email that can be switched off leads there. */
export const SETTINGS_PATH = '/settings/notifications';

export interface NoticeEmailData {
  name: string;
  type: NotificationType;
  /** The setting that decides about it. */
  preference: NotificationPreferenceCategory | null;
  title: string;
  message: string;
  /** A page of this site. */
  link?: string;
}

const ACTIONS: Partial<Record<NotificationType, string>> = {
  promotion: 'Shop now',
  cod_verification_required: 'Verify my order',
  cod_confirmation_requested: 'Confirm my order',
  cod_order_approved: 'View the order',
  cod_order_rejected: 'View the order',
  cod_risk_alert: 'Review the order',
  new_message: 'Read and reply',
  new_question: 'Answer the question',
  question_answered: 'See the answer',
  new_review: 'See the review',
  new_follower: 'Open my store',
  payment_received: 'View the order',
  product_updated: 'View the product',
  product_on_sale: 'View the product',
  product_off_sale: 'View the product',
  product_deleted: 'My products',
  listing_approved: 'View the product',
  listing_rejected: 'See why',
  listing_changes_requested: 'Edit the product',
  listing_in_review: 'My products',
  listing_checking: 'My products',
  listing_suspended: 'See why',
  moderation_alert: 'Open the moderation center',
  contact_inquiry: 'Open the inquiry',
  chat_flag: 'Open the review',
  referral_joined: 'See my referrals',
  referral_reward: 'View my coupon',
  referral_welcome: 'View my coupon',
  coupon_expiring: 'View my coupon',
};

export const noticeEmail = ({ name, type, title, message, link }: NoticeEmailData) => {
  const hello = `Hello ${firstName(name)},`;
  const action = ACTIONS[type] ?? 'View details';
  const settings = siteUrl() + SETTINGS_PATH;
  const reason = type === 'promotion' ? `you asked for offers from ${BRAND}` : `you have a ${BRAND} account and chose to get this kind of news by email`;
  const stop = type === 'promotion' ? 'Unsubscribe from offers' : 'Choose which emails you get';
  return {
    subject: title,
    html: layout({
      preheader: message,
      hasCode: false,
      reason,
      body: [
        heading(title),
        paragraph(escapeHtml(hello)),
        paragraph(escapeHtml(message).replace(/\n/g, '<br>')),
        ...(link ? [button(action, link)] : []),
        ...(siteUrl() ? [paragraph(`<a href="${escapeHtml(settings)}" style="font-size:13px;color:#64748B;">${stop}</a>`)] : []),
      ].join('\n'),
    }),
    text: [hello, '', title, message, '', ...(link ? textLink(action, link) : []), ...textLink(stop, SETTINGS_PATH), `You received this email because ${reason}.`, '', ...textFooter()].join('\n'),
  };
};
