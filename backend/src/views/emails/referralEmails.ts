import type { ReferralReward } from '@shopsphere/shared';
import { BRAND, VIOLET, day, escapeHtml, heading, layout, money, paragraph } from './layout.ts';

// The invitation of "Refer a friend". It goes to somebody without an account, so there is no name in it, and
// nothing about the sender beyond their link.

export interface ReferralInvitationData {
  /** The referral it belongs to (services/emailHooks.ts). */
  referral: string;
  /** The full address, with the sender's own code. */
  link: string;
  reward: ReferralReward;
  validityDays: number;
  expiresAt: Date;
}

/** "10% off, up to ৳500" */
export const rewardText = ({ type, value, maxDiscount }: { type: 'percentage' | 'fixed'; value: number; maxDiscount?: number | null }) =>
  type === 'percentage' ? `${value}% off${maxDiscount ? `, up to ${money(maxDiscount)}` : ''}` : `${money(value)} off`;

const small = (html: string) => `<p style="margin:0 0 18px;font-size:13px;line-height:20px;color:#64748B;word-break:break-word;">${html}</p>`;

export const referralInvitationEmail = ({ link, reward, validityDays, expiresAt }: ReferralInvitationData) => {
  const invited = `Your friend has invited you to join ${BRAND}.`;
  const about = `${BRAND} offers a great shopping experience with exciting products and exclusive discounts.`;
  const signUp = 'Sign up using the referral link below and enjoy your referral reward!';
  const terms = `Your reward: a coupon for ${rewardText(reward)}${reward.minPurchase ? `, for an order of ${money(reward.minPurchase)} or more` : ''}. It is valid for ${validityDays} days after you join. This invitation is open until ${day(new Date(expiresAt))}.`;
  const url = escapeHtml(link);
  return {
    subject: `Your Friend Invited You to ${BRAND}! 🎁`,
    html: layout({
      preheader: `Join through your friend’s link and get ${rewardText(reward)}.`,
      hasCode: false,
      reason: `a ${BRAND} customer entered this address to invite you. Not interested? Just ignore it: no account was created`,
      body: [
        heading('Your friend invited you! 🎁'),
        paragraph('Hello!'),
        paragraph(invited),
        paragraph(about),
        paragraph(signUp),
        `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px;"><tr><td style="background:${VIOLET};border-radius:10px;">
        <a href="${url}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:700;color:#FFFFFF;text-decoration:none;">Join ${BRAND}</a>
      </td></tr></table>`,
        small(`Or open this link: <a href="${url}" style="color:${VIOLET};">${url}</a>`),
        small(escapeHtml(terms)),
        `<p style="margin:0 0 20px;font-size:15px;line-height:23px;">Happy Shopping!<br>The ${BRAND} Team</p>`,
      ].join('\n'),
    }),
    text: ['Hello!', '', invited, '', about, '', signUp, '', `Join ${BRAND}:`, '', link, '', terms, '', 'Happy Shopping!', '', `The ${BRAND} Team`].join('\n'),
  };
};
