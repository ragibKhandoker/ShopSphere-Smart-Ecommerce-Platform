// Words for referrals, shared by the customer, sign-up and admin pages.
import type { ReferralEntry, ReferralFilter, ReferralFlag, ReferralProgram, ReferralReward, ReferralStatus } from '../types/referral.ts';
import { couponAmount } from './coupon.ts';
import { formatPrice } from './format.js';

export const REFERRAL_STATUS_LABELS: Record<ReferralStatus, string> = {
  invited: 'Invited',
  registered: 'Registered',
  pending_purchase: 'Pending purchase',
  completed: 'Completed',
  expired: 'Expired',
  cancelled: 'Cancelled',
};
export const REFERRAL_FILTERS: [ReferralFilter, string][] = [['all', 'All'], ...(Object.entries(REFERRAL_STATUS_LABELS) as [ReferralStatus, string][])];

export const PURCHASE_LABELS: Record<ReferralEntry['purchase'], string> = {
  none: 'No order yet',
  ordered: 'Ordered',
  completed: 'Completed',
  cancelled: 'Cancelled',
};
export const REWARD_LABELS: Record<ReferralEntry['reward'], string> = {
  pending: 'Pending',
  earned: 'Coupon earned',
  used: 'Coupon used',
  revoked: 'Taken back',
  none: 'No reward',
};

export const FLAG_LABELS: Record<ReferralFlag, string> = {
  same_network: 'Same network',
  same_phone: 'Same phone number',
  many_signups: 'Many sign-ups in a day',
  reward_spent: 'Refunded after the reward was used',
};
/** What an admin should know before judging. */
export const FLAG_HINTS: Record<ReferralFlag, string> = {
  same_network: 'The friend signed up from an address the referrer has also used. Families and offices often share one.',
  same_phone: 'The friend’s account or order has a phone number of the referrer.',
  many_signups: 'Many friends joined with this code within a day.',
  reward_spent: 'The qualifying order was refunded, but the referrer had already used the coupon.',
};

/** "10% off, up to ৳500" */
export const rewardText = (r: ReferralReward) => `${couponAmount(r)} off${r.maxDiscount ? `, up to ${formatPrice(r.maxDiscount)}` : ''}`;

/** When a friend's order counts: "delivered and paid". */
export const qualifyingText = ({ qualifyingStatus }: Pick<ReferralProgram, 'qualifyingStatus'>) =>
  ({ placed: 'paid', shipped: 'shipped and paid', delivered: 'delivered and paid' })[qualifyingStatus];
