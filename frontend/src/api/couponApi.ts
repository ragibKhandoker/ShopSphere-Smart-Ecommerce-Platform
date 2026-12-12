// Coupons (/api/coupons). The server knows whose they are from the access token.
import type {
  AdminCouponPage,
  Coupon,
  CouponFilter,
  CouponQuote,
  WelcomeCouponSettings,
  WelcomeOffer,
} from '../types/coupon.ts';
import { request } from './client.js';

export const couponApi = {
  /** The signed-in customer's coupons, newest first. */
  mine: (): Promise<{ coupons: Coupon[] }> => request('/coupons/my-coupons'),

  /** What the code takes off this cart. Doesn't use the coupon up; placing the order does. */
  validate: (code: string, items: { productId: string; quantity: number }[]): Promise<CouponQuote> =>
    request('/coupons/validate', { method: 'POST', body: JSON.stringify({ code, items }) }),

  /** Public: what new members get, or null when there is no offer. */
  welcomeOffer: (): Promise<{ offer: WelcomeOffer | null }> => request('/coupons/welcome-offer'),

  // ---------- Admin ----------
  all: (params: { status: CouponFilter; search?: string; page?: number }): Promise<AdminCouponPage> => {
    const q = new URLSearchParams({ status: params.status, page: String(params.page ?? 1) });
    if (params.search) q.set('search', params.search);
    return request(`/admin/coupons?${q}`);
  },
  settings: (): Promise<{ settings: WelcomeCouponSettings }> => request('/admin/coupons/settings'),
  saveSettings: (settings: WelcomeCouponSettings): Promise<{ settings: WelcomeCouponSettings; message: string }> =>
    request('/admin/coupons/settings', { method: 'PUT', body: JSON.stringify(settings) }),
};
