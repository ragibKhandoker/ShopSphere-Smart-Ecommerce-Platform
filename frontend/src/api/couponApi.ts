// Coupons (/api/v1/coupons). The server knows whose they are from the access token.
import type {
  AdminCouponListResponse,
  AdminCouponQuery,
  CartLine,
  CouponListResponse,
  CouponSettingsResponse,
  SaveCouponSettingsResponse,
  ValidateCouponRequest,
  ValidateCouponResponse,
  WelcomeCouponSettings,
  WelcomeOfferResponse,
} from '@shopsphere/shared';
import { request, send } from './client.ts';

export const couponApi = {
  /** The signed-in customer's coupons, newest first. */
  mine: () => request<CouponListResponse>('/coupons/my-coupons'),

  /** What the code takes off this cart. Doesn't use the coupon up; placing the order does. */
  validate: (code: string, items: CartLine[]) =>
    send<ValidateCouponResponse>('POST', '/coupons/validate', { code, items } satisfies ValidateCouponRequest),

  /** Public: what new members get, or null when there is no offer. */
  welcomeOffer: () => request<WelcomeOfferResponse>('/coupons/welcome-offer'),

  // ---------- Admin ----------
  all: (params: AdminCouponQuery & Required<Pick<AdminCouponQuery, 'status'>>) => {
    const q = new URLSearchParams({ status: params.status, page: String(params.page ?? 1) });
    if (params.search) q.set('search', params.search);
    return request<AdminCouponListResponse>(`/admin/coupons?${q}`);
  },
  settings: () => request<CouponSettingsResponse>('/admin/coupons/settings'),
  saveSettings: (settings: WelcomeCouponSettings) =>
    send<SaveCouponSettingsResponse>('PUT', '/admin/coupons/settings', settings),
};
