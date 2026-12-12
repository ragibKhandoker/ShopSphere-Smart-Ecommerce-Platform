// Words for coupons, shared by the customer and admin pages.
import type { Coupon, CouponState } from '../types/coupon.ts';
import { formatPrice } from './format.js';

export const COUPON_STATE_LABELS: Record<CouponState, string> = {
  active: 'Active',
  used: 'Used',
  expired: 'Expired',
  disabled: 'Not active',
};

/** "10%" or "৳200". */
export const couponAmount = (c: Pick<Coupon, 'type' | 'value'>) => (c.type === 'percentage' ? `${c.value}%` : formatPrice(c.value));

/** "Today", "Tomorrow", "12 days left". Empty when more than a month away or over. */
export const timeLeft = (expiresAt: string) => {
  const days = Math.floor((Date.parse(expiresAt) - Date.now()) / 86_400_000);
  if (days < 0 || days > 31) return '';
  return days === 0 ? 'Ends within a day' : `${days} ${days === 1 ? 'day' : 'days'} left`;
};
