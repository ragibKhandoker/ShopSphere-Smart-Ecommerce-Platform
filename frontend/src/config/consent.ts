// The cookie policy's settings (docs/COOKIE_CONSENT.md). Change CONSENT_VERSION whenever the cookie policy
// changes in a way visitors must agree to again: everyone whose consent has another version sees the banner again.

/** The current cookie policy version, e.g. "2026-12". 1–20 letters, numbers, dots or dashes. */
export const CONSENT_VERSION: string = import.meta.env.VITE_CONSENT_VERSION || '2026-12';

const days = Number(import.meta.env.VITE_CONSENT_MAX_AGE_DAYS);
/** How long a decision is valid before the visitor is asked again (default 180 days). */
export const CONSENT_MAX_AGE_DAYS = Number.isInteger(days) && days > 0 && days <= 395 ? days : 180;

/** The first-party cookie that keeps the decision. Readable by the page on purpose: it holds no secret. */
export const CONSENT_COOKIE = 'ss_consent';

/** Where the policy explains every cookie and storage key (pages/CookiePolicyPage.tsx). */
export const COOKIE_POLICY_PATH = '/cookie-policy';
export const PRIVACY_POLICY_PATH = '/privacy-policy';
