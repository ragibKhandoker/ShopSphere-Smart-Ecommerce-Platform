// Words for coupons, shared by the customer and admin pages.
import type { OrderCoupon } from '@shopsphere/shared';
import type { Coupon, CouponState, PromoCode, PromoCodeState, PromoCodeType } from '../types/coupon.ts';
import { formatPrice } from './format.js';

export const COUPON_STATE_LABELS: Record<CouponState, string> = {
  active: 'Active',
  used: 'Used',
  expired: 'Expired',
  disabled: 'Not active',
};

/** "10%" or "৳200". */
export const couponAmount = (c: Pick<Coupon, 'type' | 'value'>) => (c.type === 'percentage' ? `${c.value}%` : formatPrice(c.value));

/** What the customer got it for. */
export const couponTitle = ({ referralRole }: Pick<Coupon, 'referralRole'>) =>
  referralRole === 'referrer' ? 'Your reward for inviting a friend' : referralRole === 'friend' ? 'Your reward for joining through a friend' : 'Your exclusive welcome reward';

export const PROMO_STATE_LABELS: Record<PromoCodeState, string> = {
  active: 'Active',
  scheduled: 'Starts later',
  used_up: 'Limit reached',
  expired: 'Expired',
  disabled: 'Switched off',
};

export const PROMO_TYPE_LABELS: Record<PromoCodeType, string> = {
  percentage: 'Percentage',
  fixed: 'Fixed amount',
  free_shipping: 'Free shipping',
};

/** "20%", "৳200" or "Free shipping". */
export const promoAmount = (p: Pick<PromoCode, 'type' | 'value'>) => (p.type === 'free_shipping' ? PROMO_TYPE_LABELS.free_shipping : couponAmount({ type: p.type, value: p.value }));

/** What a placed order says about its discount: "20% off products for ৳5,000, at most ৳800". Nothing for free delivery. */
export const orderCouponTerms = (c: OrderCoupon) =>
  c.type === 'free_shipping' ? '' : `${promoAmount(c)} off products for ${formatPrice(c.eligibleSubtotal)}${c.maxDiscount ? `, at most ${formatPrice(c.maxDiscount)}` : ''}`;

/** "3 of 100 used" */
export const promoUses = (p: Pick<PromoCode, 'usedCount' | 'usageLimit'>) => `${p.usedCount} ${p.usageLimit === null ? 'used, no limit' : `of ${p.usageLimit} used`}`;

// Promo codes run by the day in Bangladesh, whatever the browser's own time zone.
const DHAKA = 'Asia/Dhaka';
export const promoDay = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: DHAKA });
/** For a date field: "2026-12-31", or '' for none. */
export const promoDateInput = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: DHAKA }) : '');

/** "From 1 Dec 2026 until 31 Dec 2026", "No end date" */
export const promoPeriod = ({ startsAt, expiresAt }: Pick<PromoCode, 'startsAt' | 'expiresAt'>) =>
  [startsAt && `From ${promoDay(startsAt)}`, expiresAt ? `${startsAt ? 'until' : 'Until'} ${promoDay(expiresAt)}` : !startsAt && 'No end date'].filter(Boolean).join(' ');

/** "Today", "Tomorrow", "12 days left". Empty when more than a month away or over. */
export const timeLeft = (expiresAt: string) => {
  const days = Math.floor((Date.parse(expiresAt) - Date.now()) / 86_400_000);
  if (days < 0 || days > 31) return '';
  return days === 0 ? 'Ends within a day' : `${days} ${days === 1 ? 'day' : 'days'} left`;
};
