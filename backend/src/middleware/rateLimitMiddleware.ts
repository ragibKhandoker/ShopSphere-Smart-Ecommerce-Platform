import type { Request, Response } from 'express';
import { ipKeyGenerator, rateLimit, type Options } from 'express-rate-limit';
import { MongoRateLimitStore, useSharedStore } from '../services/rateLimitStore.ts';
import { fail } from '../utils/apiResponse.ts';
import { loginRequest } from '../validators/authValidator.ts';
import { validated } from './validateMiddleware.ts';

// Rate limits (docs/SECURITY.md): one general limit for the whole API (generalApiLimiter, in app.js) and
// stricter ones per endpoint below. Every limit can be changed with its environment variable.
// Clients are told apart by IP (IPv6 by /56 network) or, after authMiddleware, by account. Counts live in
// memory, or in MongoDB with RATE_LIMIT_STORE=mongo when several server instances run (services/rateLimitStore.ts).
// Over the limit: 429 RATE_LIMITED with Retry-After and the RateLimit headers of the IETF draft.
//
// Per-IP limits for the sign-up and sign-in endpoints. They sit in front of the per-email limits in
// registrationController (60 s cooldown, codes per hour, 5 tries per code), so one address
// can't flood inboxes with codes or try codes for many sign-ups at once.
// Behind a proxy (Render, Vercel…) app.js sets "trust proxy" so req.ip is the visitor's IP.

const limitFromEnv = (name: string, fallback: number) => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

const limiter = (
  envName: string,
  fallbackMax: number,
  message: string,
  {
    skipSuccessfulRequests = false,
    windowMs = 15 * 60_000,
    ...options
  }: Pick<Partial<Options>, 'skipSuccessfulRequests' | 'keyGenerator' | 'requestWasSuccessful' | 'skip'> & { windowMs?: number } = {},
) =>
  rateLimit({
    windowMs,
    limit: () => limitFromEnv(envName, fallbackMax),
    skipSuccessfulRequests,
    ...options,
    ...(useSharedStore() && { store: new MongoRateLimitStore(envName) }),
    // The database being down mustn't lock everyone out: the request goes through and the error is logged.
    passOnStoreError: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req: Request, res: Response, _next, { statusCode }) => {
      const resetTime = (req as Request & { rateLimit?: { resetTime?: Date } }).rateLimit?.resetTime;
      const retryAfter = resetTime ? Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000)) : 900;
      fail(res, statusCode, 'RATE_LIMITED', message, { retryAfter });
    },
  });

/** POST /api/v1/auth/register: 10 sign-up attempts per IP per 15 minutes. */
export const registerLimiter = limiter(
  'REGISTER_RATE_LIMIT',
  10,
  'Too many sign-up attempts from this network. Please wait 15 minutes and try again.',
);

/** POST /api/v1/auth/verify-otp: 30 code checks per IP per 15 minutes. */
export const verifyOtpLimiter = limiter(
  'OTP_VERIFY_RATE_LIMIT',
  30,
  'Too many verification attempts from this network. Please wait a few minutes and try again.',
);

/** POST /api/v1/auth/resend-otp: 10 resends per IP per 15 minutes. */
export const resendOtpLimiter = limiter(
  'OTP_RESEND_RATE_LIMIT',
  10,
  'Too many code requests from this network. Please wait a few minutes and try again.',
);

/** POST /api/v1/auth/login: 5 failed sign-ins per IP per 15 minutes (successful ones don't count). */
export const loginLimiter = limiter(
  'LOGIN_RATE_LIMIT',
  5,
  'Too many failed sign-in attempts from this network. Please wait 15 minutes and try again.',
  { skipSuccessfulRequests: true },
);

const guessKey = (req: Request, email: string) => `${ipKeyGenerator(req.ip ?? '')}|${email}`;

/**
 * POST /api/v1/auth/login: 15 wrong passwords per IP for one email per 24 hours. services/signInLock.ts pauses
 * an account whoever is guessing; this keeps one attacker from pausing it again and again, as their tries
 * stop reaching it. Goes after validateRequest(loginRequest). The controller says what was a wrong password:
 * tries refused during a pause don't count.
 */
export const accountGuessLimiter = limiter(
  'LOGIN_GUESS_DAILY_LIMIT',
  15,
  'Too many wrong passwords for this account from this network today. Reset your password, or try again tomorrow.',
  {
    windowMs: 24 * 60 * 60_000,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.locals.wrongPassword !== true,
    keyGenerator: (req) => guessKey(req, validated(req, loginRequest).body.email),
  },
);

/** After a password reset from this IP. */
export const forgetGuesses = (req: Request, email: string) => accountGuessLimiter.resetKey(guessKey(req, email));

/** POST /api/v1/auth/two-factor/verify and /enable/verify: 30 code checks per IP per 15 minutes. */
export const twoFactorVerifyLimiter = limiter(
  'TWO_FACTOR_VERIFY_RATE_LIMIT',
  30,
  'Too many verification attempts from this network. Please wait a few minutes and try again.',
);

/** POST /api/v1/auth/two-factor/resend: 10 resends per IP per 15 minutes. */
export const twoFactorResendLimiter = limiter(
  'TWO_FACTOR_RESEND_RATE_LIMIT',
  10,
  'Too many code requests from this network. Please wait a few minutes and try again.',
);

/**
 * PATCH /api/v1/auth/two-factor/enable and /disable: 10 per account per 15 minutes, whatever the network,
 * so a stolen session can't be used to guess the password. Goes after authMiddleware.
 */
export const twoFactorSettingsLimiter = limiter(
  'TWO_FACTOR_SETTINGS_RATE_LIMIT',
  10,
  'Too many attempts to change two-step sign-in. Please wait 15 minutes and try again.',
  { keyGenerator: (req) => (req as Request & { user: { id: string } }).user.id },
);

/** /api/v1/auth/sessions and /api/v1/auth/devices: 100 per account per 15 minutes. Goes after authMiddleware. */
export const deviceLimiter = limiter('DEVICE_RATE_LIMIT', 100, 'Too many requests. Please wait a few minutes and try again.', {
  keyGenerator: (req) => (req as Request & { user: { id: string } }).user.id,
});

/** POST /api/v1/auth/refresh: 60 per IP per 15 minutes (a tab refreshes about every 15 minutes). */
export const refreshLimiter = limiter(
  'REFRESH_RATE_LIMIT',
  60,
  'Too many session refreshes from this network. Please wait a few minutes and try again.',
);

/** POST /api/v1/auth/forgot-password: 10 code requests per IP per 15 minutes. */
export const forgotPasswordLimiter = limiter(
  'FORGOT_PASSWORD_RATE_LIMIT',
  10,
  'Too many password reset requests from this network. Please wait 15 minutes and try again.',
);

/** POST /api/v1/auth/verify-reset-code: 30 code checks per IP per 15 minutes. */
export const verifyResetCodeLimiter = limiter(
  'RESET_VERIFY_RATE_LIMIT',
  30,
  'Too many verification attempts from this network. Please wait a few minutes and try again.',
);

/** POST /api/v1/auth/reset-password: 10 per IP per 15 minutes. */
export const resetPasswordLimiter = limiter(
  'RESET_PASSWORD_RATE_LIMIT',
  10,
  'Too many password reset attempts from this network. Please wait a few minutes and try again.',
);

/** POST / PUT / PATCH / DELETE /api/v1/categories: 120 category changes per IP per 15 minutes. */
export const categoryWriteLimiter = limiter(
  'CATEGORY_WRITE_RATE_LIMIT',
  120,
  'Too many category changes from this network. Please wait a few minutes and try again.',
);

/** POST / PUT / PATCH / DELETE /api/v1/brands: 120 brand changes per IP per 15 minutes. */
export const brandWriteLimiter = limiter(
  'BRAND_WRITE_RATE_LIMIT',
  120,
  'Too many brand changes from this network. Please wait a few minutes and try again.',
);

/** POST / PUT / DELETE /api/v1/products: 120 product changes per IP per 15 minutes. */
export const productWriteLimiter = limiter(
  'PRODUCT_WRITE_RATE_LIMIT',
  120,
  'Too many product changes from this network. Please wait a few minutes and try again.',
);

/** POST /api/v1/coupons/validate: 120 per IP per 15 minutes (the checkout asks again when the cart changes). */
export const couponCheckLimiter = limiter(
  'COUPON_CHECK_RATE_LIMIT',
  120,
  'Too many coupon attempts from this network. Please wait a few minutes and try again.',
);

/** POST / DELETE /api/v1/wishlist: 300 wishlist changes per IP per 15 minutes. */
export const wishlistWriteLimiter = limiter(
  'WISHLIST_WRITE_RATE_LIMIT',
  300,
  'Too many wishlist changes from this network. Please wait a few minutes and try again.',
);

/**
 * POST /api/v1/stock-notifications/subscribe: 30 per account, or per IP for guests, per 15 minutes. Goes after
 * optionalAuth.
 */
export const stockSubscribeLimiter = limiter(
  'STOCK_NOTIFICATION_RATE_LIMIT',
  30,
  'Too many notification requests in a short time. Please wait a few minutes and try again.',
  { keyGenerator: (req) => (req as Request & { user?: { id: string } }).user?.id ?? ipKeyGenerator(req.ip ?? '') },
);

/** POST /api/v1/search/events: 100 searches of guests per IP per 15 minutes. */
export const searchEventLimiter = limiter(
  'SEARCH_EVENT_RATE_LIMIT',
  100,
  'Too many searches from this network. Please wait a few minutes and try again.',
);

/** POST /api/v1/search/results: 200 search results per IP per 15 minutes. Each search counts once a day anyway. */
export const searchResultLimiter = limiter(
  'SEARCH_RESULT_RATE_LIMIT',
  200,
  'Too many searches from this network. Please wait a few minutes and try again.',
);

/**
 * GET /api/v1/products/semantic-search: 120 searches per IP per 15 minutes (docs/SEMANTIC_SEARCH.md). Each new search
 * may cost a call to OpenAI; SEMANTIC_QUERY_EMBEDS_PER_MINUTE also caps those for everybody together.
 */
export const semanticSearchLimiter = limiter(
  'SEMANTIC_SEARCH_RATE_LIMIT',
  120,
  'Too many searches in a short time. Please wait a few minutes and try again.',
);

/** GET /api/v1/products/semantic-search/suggestions: 300 per IP per 15 minutes (the box asks only when typing pauses). */
export const semanticSuggestLimiter = limiter(
  'SEMANTIC_SUGGEST_RATE_LIMIT',
  300,
  'Too many suggestions in a short time. Please wait a few minutes and try again.',
);

/** POST /api/v1/search/feedback: 30 per IP per 15 minutes (one answer per search, changing it is allowed). */
export const searchFeedbackLimiter = limiter(
  'SEARCH_FEEDBACK_RATE_LIMIT',
  30,
  'Too much feedback in a short time. Please wait a few minutes and try again.',
);

/** Admin > Search evaluation: changes and runs, 120 per IP per 15 minutes (runs are also limited by the queue). */
export const evaluationWriteLimiter = limiter(
  'ASSISTANT_EVALUATION_RATE_LIMIT',
  120,
  'Too many evaluation changes in a short time. Please wait a few minutes and try again.',
);

const byAccount = { keyGenerator: (req: Request) => (req as Request & { user: { id: string } }).user.id };

/**
 * POST /api/v1/referrals/invite: 30 requests per account per hour, whatever the answer. How many invitations may be
 * sent a day is a setting (services/referralQuota.ts). Goes after authMiddleware.
 */
export const referralInviteLimiter = limiter(
  'REFERRAL_INVITE_RATE_LIMIT',
  30,
  'Too many invitation attempts in a short time. Please wait a while and try again.',
  { ...byAccount, windowMs: 60 * 60_000 },
);

/** GET /api/v1/referrals/validate/:code: 60 per IP per 15 minutes, so codes can't be guessed. */
export const referralCheckLimiter = limiter(
  'REFERRAL_CHECK_RATE_LIMIT',
  60,
  'Too many requests from this network. Please wait a few minutes and try again.',
);

/** POST /api/v1/stores/:slug/view: 120 visits per IP per 15 minutes, to all stores together. */
export const storeViewLimiter = limiter(
  'STORE_VIEW_RATE_LIMIT',
  120,
  'Too many requests from this network. Please wait a few minutes and try again.',
);

/** /api/v1/stores/:slug/follow: 200 per account per 15 minutes. Goes after authMiddleware. */
export const followLimiter = limiter(
  'STORE_FOLLOW_RATE_LIMIT',
  200,
  'You’re doing that too often. Please wait a few minutes and try again.',
  byAccount,
);

/** PUT / DELETE /api/v1/reviews: 60 per account per 15 minutes. Goes after authMiddleware. */
export const reviewWriteLimiter = limiter(
  'REVIEW_WRITE_RATE_LIMIT',
  60,
  'Too many reviews in a short time. Please wait a few minutes and try again.',
  byAccount,
);

/** Changing /api/v1/seller/shop and its photos: 60 per account per 15 minutes. Goes after authMiddleware. */
export const shopWriteLimiter = limiter(
  'SHOP_WRITE_RATE_LIMIT',
  60,
  'Too many changes to your shop. Please wait a few minutes and try again.',
  byAccount,
);

/** PATCH /api/v1/seller/products/:id/low-stock-threshold: 100 per account per 15 minutes. Goes after authMiddleware. */
export const stockThresholdLimiter = limiter(
  'STOCK_THRESHOLD_RATE_LIMIT',
  100,
  'Too many changes to your stock alerts. Please wait a few minutes and try again.',
  byAccount,
);

/** POST /api/v1/orders: 60 per account per 15 minutes. Goes after authMiddleware. */
export const orderPlaceLimiter = limiter(
  'ORDER_PLACE_RATE_LIMIT',
  60,
  'Too many orders in a short time. Please wait a few minutes and try again.',
  byAccount,
);

/** Cancelling an order or asking for it: 60 per account per 15 minutes. Goes after authMiddleware. */
export const orderCancelLimiter = limiter(
  'ORDER_CANCEL_RATE_LIMIT',
  60,
  'Too many cancellations in a short time. Please wait a few minutes and try again.',
  byAccount,
);

/** Changing /api/v1/seller/orders: 300 per account per 15 minutes. Goes after authMiddleware. */
export const sellerOrderLimiter = limiter(
  'SELLER_ORDER_RATE_LIMIT',
  300,
  'Too many order changes in a short time. Please wait a few minutes and try again.',
  byAccount,
);

/** /api/v1/seller/analytics: 300 reads per account per 15 minutes (a page load is about 10). Goes after authMiddleware. */
export const sellerAnalyticsLimiter = limiter(
  'SELLER_ANALYTICS_RATE_LIMIT',
  300,
  'Too many analytics requests in a short time. Please wait a few minutes and try again.',
  byAccount,
);

/** /api/v1/seller/analytics/export: 30 CSV downloads per account per 15 minutes. */
export const analyticsExportLimiter = limiter('ANALYTICS_EXPORT_RATE_LIMIT', 30, 'Too many downloads in a short time. Please wait a few minutes and try again.', byAccount);

/** /api/v1/search/recent: 300 per account per 15 minutes. Goes after authMiddleware. */
export const recentSearchLimiter = limiter(
  'RECENT_SEARCH_RATE_LIMIT',
  300,
  'Too many requests. Please wait a few minutes and try again.',
  { keyGenerator: (req) => (req as Request & { user: { id: string } }).user.id },
);

/** Changing /api/v1/notifications: 600 per account per 15 minutes. Goes after authMiddleware. */
export const notificationWriteLimiter = limiter(
  'NOTIFICATION_WRITE_RATE_LIMIT',
  600,
  'Too many changes in a short time. Please wait a few minutes and try again.',
  byAccount,
);

/**
 * Push notification devices (POST/DELETE /api/v1/notifications/push/devices): 30 per account per 15 minutes. A browser
 * registers once per sign-in and again when its token is renewed, so this only stops a script filling the table.
 */
export const pushDeviceLimiter = limiter(
  'PUSH_DEVICE_RATE_LIMIT',
  30,
  'Too many changes to push notifications in a short time. Please wait a few minutes and try again.',
  byAccount,
);

/** POST /api/v1/notifications/push/test: 5 per account per 15 minutes. */
export const pushTestLimiter = limiter('PUSH_TEST_RATE_LIMIT', 5, 'Too many test notifications. Please wait a few minutes and try again.', byAccount);

/**
 * Sending admin messages (send now, schedule, retry failed): 20 per admin per hour, so a slip can't flood every
 * inbox. Each message is also sent only once whatever happens (docs/ADMIN_MESSAGES.md).
 */
export const messageSendLimiter = limiter(
  'MESSAGE_SEND_RATE_LIMIT',
  20,
  'Too many messages sent in a short time. Please wait a while before sending another.',
  { ...byAccount, windowMs: 60 * 60_000 },
);

/** Saving, deleting and cancelling admin messages: 120 per admin per 15 minutes. */
export const messageWriteLimiter = limiter('MESSAGE_WRITE_RATE_LIMIT', 120, 'Too many changes to messages in a short time. Please wait a few minutes.', byAccount);

/** Counting recipients and searching accounts while writing a message: 300 per admin per 15 minutes. */
export const messageReadLimiter = limiter('MESSAGE_PREVIEW_RATE_LIMIT', 300, 'Too many recipient lookups in a short time. Please wait a few minutes.', byAccount);

/** POST /api/v1/admin/email-logs/:id/retry: 60 per admin per 15 minutes. Each email is sent again once anyway. */
export const emailRetryLimiter = limiter('EMAIL_RETRY_RATE_LIMIT', 60, 'Too many emails sent again in a short time. Please wait a few minutes.', byAccount);

/** Writing to /api/v1/chat: 600 per account per 15 minutes. Messages also have a per-minute limit (services/chat.ts). */
export const chatWriteLimiter = limiter('CHAT_WRITE_RATE_LIMIT', 600, 'Too many messages in a short time. Please wait a few minutes.', byAccount);

/** Blocking and unblocking accounts: 120 per admin per 15 minutes. */
export const userStatusLimiter = limiter('USER_STATUS_RATE_LIMIT', 120, 'Too many account changes in a short time. Please wait a few minutes.', byAccount);

// ---------- The whole API ----------

/**
 * Pictures, the health check and CORS preflights don't count: a product grid alone loads dozens of photos.
 * The path is the one under /api, with or without the version: "/v1/health", "/uploads/products/<file>".
 */
const NOT_COUNTED = /^\/(v\d+\/)?(health$|uploads\/|users\/[^/]+\/photo$)/;

/**
 * Every /api request: RATE_LIMIT_MAX_REQUESTS (default 600) per IP per RATE_LIMIT_WINDOW_MS (default 15 minutes).
 * A ceiling against scripts and floods, high enough for a family or an office behind one IP: one page of the
 * shop makes 5–15 API calls. The endpoint limits below are much stricter where it matters.
 */
export const generalApiLimiter = limiter('RATE_LIMIT_MAX_REQUESTS', 600, 'Too many requests. Please try again later.', {
  windowMs: limitFromEnv('RATE_LIMIT_WINDOW_MS', 15 * 60_000),
  skip: (req) => req.method === 'OPTIONS' || (req.method === 'GET' && NOT_COUNTED.test(req.path)),
});

// ---------- More sensitive endpoints ----------

/** POST /api/v1/auth/google: 20 failed Google sign-ins per IP per 15 minutes (successful ones don't count). */
export const googleLoginLimiter = limiter(
  'GOOGLE_LOGIN_RATE_LIMIT',
  20,
  'Too many sign-in attempts from this network. Please wait 15 minutes and try again.',
  { skipSuccessfulRequests: true },
);

/** PUT /api/v1/users/change-password: 5 per account per 15 minutes, so a stolen session can't guess the password. */
export const passwordChangeLimiter = limiter(
  'PASSWORD_CHANGE_RATE_LIMIT',
  5,
  'Too many password change attempts. Please wait 15 minutes and try again.',
  byAccount,
);

/** Changing the profile photo: 30 per account per 15 minutes. Goes after authMiddleware. */
export const profilePhotoLimiter = limiter(
  'PROFILE_PHOTO_RATE_LIMIT',
  30,
  'Too many photo changes in a short time. Please wait a few minutes.',
  byAccount,
);

/** POST /api/v1/newsletter: 10 sign-ups per IP per 15 minutes. */
export const newsletterLimiter = limiter(
  'NEWSLETTER_RATE_LIMIT',
  10,
  'Too many newsletter sign-ups from this network. Please wait 15 minutes and try again.',
);

/** /api/v1/consent: 60 per IP per 15 minutes. A visitor saves a decision now and then, not every second. */
/**
 * POST /api/v1/security/csp-report: browsers send one report per blocked resource, so a broken page can send
 * many; more than this per IP address in 15 minutes is a script, not a page.
 */
// Product views and add-to-carts (POST /api/v1/homepage/events): a shopper sends one per product page or cart
// addition; repeats are counted once anyway.
export const productEventLimiter = limiter('PRODUCT_EVENT_RATE_LIMIT', 300, 'Too many requests.');

export const cspReportLimiter = limiter('CSP_REPORT_RATE_LIMIT', 100, 'Too many reports.');

export const consentLimiter = limiter('CONSENT_RATE_LIMIT', 60, 'Too many requests. Please try again later.');

// ---------- Account data and closing (docs/ACCOUNT_DATA.md) ----------

/**
 * POST /api/v1/account/data-export and the downloads: 30 per account per hour. How many files can be made a
 * day is DATA_EXPORT_DAILY_LIMIT (services/dataExports.ts); this one stops a script fetching the file over
 * and over.
 */
export const dataExportLimiter = limiter('DATA_EXPORT_RATE_LIMIT', 30, 'Too many data download requests. Please wait a while and try again.', {
  ...byAccount,
  windowMs: 60 * 60_000,
});

/** Asking for a closing code and closing: 10 per account per 15 minutes, so the password can't be guessed. */
export const closureLimiter = limiter('ACCOUNT_CLOSURE_RATE_LIMIT', 10, 'Too many attempts. Please wait 15 minutes and try again.', byAccount);

/** POST /api/v1/account/closure/cancel (not signed in): 10 per IP per 15 minutes. */
export const restoreLimiter = limiter('ACCOUNT_RESTORE_RATE_LIMIT', 10, 'Too many attempts from this network. Please wait 15 minutes and try again.');

/** POST /api/v1/admin/account-deletions/:id/retry: 30 per admin per 15 minutes. */
export const deletionRetryLimiter = limiter('DELETION_RETRY_RATE_LIMIT', 30, 'Too many retries in a short time. Please wait a few minutes.', byAccount);

// ---------- Product questions and answers (docs/PRODUCT_QA.md) ----------

/** POST /api/v1/products/:productId/questions: 10 questions per account per 15 minutes. */
export const questionAskLimiter = limiter('QUESTION_RATE_LIMIT', 10, 'Too many questions in a short time. Please wait a few minutes and try again.', byAccount);

/** POST /api/v1/questions/:questionId/helpful: 120 votes per account per 15 minutes. */
export const questionVoteLimiter = limiter('QUESTION_VOTE_RATE_LIMIT', 120, 'Too many votes in a short time. Please wait a few minutes.', byAccount);

/** POST /api/v1/questions/:questionId/report: 20 reports per account per 15 minutes. */
export const questionReportLimiter = limiter('QUESTION_REPORT_RATE_LIMIT', 20, 'Too many reports in a short time. Please wait a few minutes.', byAccount);

/** Answering and editing answers (sellers and admins): 120 per account per 15 minutes. */
export const answerLimiter = limiter('ANSWER_RATE_LIMIT', 120, 'Too many answers in a short time. Please wait a few minutes.', byAccount);

// ---------- Flash sales and campaigns (docs/CAMPAIGNS.md) ----------

/** Creating, changing, pausing, cancelling and deleting campaigns: 120 per admin per 15 minutes. */
export const campaignWriteLimiter = limiter('CAMPAIGN_WRITE_RATE_LIMIT', 120, 'Too many campaign changes in a short time. Please wait a few minutes.', byAccount);

/** POST /api/v1/cart/prices: 240 per IP per 15 minutes (the cart and checkout ask again when the cart changes). */
export const cartPricesLimiter = limiter('CART_PRICES_RATE_LIMIT', 240, 'Too many price checks from this network. Please wait a few minutes.');

/** PUT /api/v1/cart: 600 per account per 15 minutes (sent a moment after the cart changes). Goes after authMiddleware. */
export const cartWriteLimiter = limiter('CART_WRITE_RATE_LIMIT', 600, 'Too many cart changes in a short time. Please wait a few minutes.', byAccount);

/** PATCH /api/v1/notifications/preferences: 120 per account per 15 minutes. Goes after authMiddleware. */
export const notificationPreferencesLimiter = limiter('NOTIFICATION_PREFERENCES_RATE_LIMIT', 120, 'Too many changes to your notification settings. Please wait a few minutes and try again.', byAccount);

// ---------- Database maintenance (docs/DATABASE_MAINTENANCE.md), per admin ----------

/** Previews, settings, schedules, verifications, protecting and deleting backups: 120 per 15 minutes. */
export const maintenanceWriteLimiter = limiter('MAINTENANCE_WRITE_RATE_LIMIT', 120, 'Too many maintenance changes in a short time. Please wait a few minutes.', byAccount);

/** Starting backups and clean-ups: 20 per hour (each is a heavy job, and only one runs at a time anyway). */
export const maintenanceJobLimiter = limiter('MAINTENANCE_JOB_RATE_LIMIT', 20, 'Too many backups or clean-ups started in a short time. Please wait a while.', { ...byAccount, windowMs: 60 * 60_000 });

/** Restores: 5 per hour. Wrong passwords count too. */
export const databaseRestoreLimiter = limiter('DATABASE_RESTORE_RATE_LIMIT', 5, 'Too many restore attempts. Please wait an hour before trying again.', { ...byAccount, windowMs: 60 * 60_000 });

/** Backup downloads: 20 per hour. */
export const backupDownloadLimiter = limiter('BACKUP_DOWNLOAD_RATE_LIMIT', 20, 'Too many backup downloads in a short time. Please wait a while.', { ...byAccount, windowMs: 60 * 60_000 });

// ---------- Shopping assistant and Help Center (docs/AI_TOOL_BASED_ANSWERS.md) ----------

/** Signed in: per account; guests: per IP network (after optionalAuth). */
const byAccountOrIp = {
  keyGenerator: (req: Request) => {
    const user = (req as Request & { user?: { id: string } }).user;
    return user ? `user:${user.id}` : `ip:${ipKeyGenerator(req.ip ?? '', 56)}`;
  },
};

/** POST /api/v1/assistant/messages: 30 questions per account (or guest network) per 15 minutes. Each one calls the AI. */
export const assistantMessageLimiter = limiter('ASSISTANT_RATE_LIMIT', 30, 'You’ve asked a lot of questions in a short time. Please wait a few minutes and try again.', byAccountOrIp);

/** Reading and deleting assistant conversations: 300 per account (or guest network) per 15 minutes. */
export const assistantReadLimiter = limiter('ASSISTANT_READ_RATE_LIMIT', 300, 'Too many requests. Please wait a few minutes.', byAccountOrIp);

/** Writing, publishing and deleting Help Center articles: 120 per admin per 15 minutes. */
export const helpArticleWriteLimiter = limiter('HELP_ARTICLE_WRITE_RATE_LIMIT', 120, 'Too many article changes in a short time. Please wait a few minutes.', byAccount);

// ---------- Legal pages and the contact form (docs/LEGAL_PAGES.md) ----------

/** POST /api/v1/contact: 5 messages per IP address per 15 minutes. */
export const contactLimiter = limiter('CONTACT_RATE_LIMIT', 5, 'You’ve sent several messages in a short time. Please wait a few minutes and try again.');

/** Accepting policies: 60 per account per 15 minutes. Goes after authMiddleware. */
export const policyAcceptLimiter = limiter('POLICY_ACCEPT_RATE_LIMIT', 60, 'Too many requests. Please wait a few minutes.', byAccount);

/** Editing and publishing legal pages and business details, and handling inquiries: 200 per admin per 15 minutes. */
export const legalWriteLimiter = limiter('LEGAL_WRITE_RATE_LIMIT', 200, 'Too many changes in a short time. Please wait a few minutes.', byAccount);

// Listing moderation (docs/LISTING_MODERATION.md): admin decisions and rule changes, per admin account.
export const moderationWriteLimiter = limiter(
  'LISTING_MODERATION_RATE_LIMIT',
  300,
  'Too many moderation actions in a short time. Please wait a few minutes and try again.',
);

// Sellers reading their listings' moderation status.
export const moderationReadLimiter = limiter(
  'LISTING_MODERATION_SELLER_RATE_LIMIT',
  300,
  'Too many requests. Please wait a few minutes and try again.',
);

// The moderation job queue (docs/AI_MODERATION_QUEUE.md): re-analyses and retries queue paid AI reviews, and a seller's
// resubmission a check, so they are limited more than other moderation actions.
export const moderationRequeueLimiter = limiter(
  'MODERATION_REQUEUE_RATE_LIMIT',
  60,
  'Too many checks queued in a short time. Please wait a few minutes and try again.',
);

// Copied-photo detection (docs/COPIED_PHOTOS.md): checking a photo downloads and decodes it, so it is limited more
// tightly than other reads.
export const photoCheckLimiter = limiter(
  'IMAGE_HASH_CHECK_RATE_LIMIT',
  60,
  'Too many photo checks from this network. Please wait a few minutes and try again.',
);

// Odd-price detection (docs/PRICE_ANOMALY.md): price checks from the product form, which runs one as the seller types.
export const priceAnalyzeLimiter = limiter(
  'PRICE_ANOMALY_ANALYZE_RATE_LIMIT',
  300,
  'Too many price checks. Please wait a few minutes, then try again.',
);

// Flagged chats (docs/FLAGGED_CHATS.md), per admin per 15 minutes. Conversations have a limit of their own, so an account that
// was taken over can't copy them all.
export const chatFlagReadLimiter = limiter('CHAT_FLAG_READ_RATE_LIMIT', 600, 'Too many requests. Please wait a few minutes.', byAccount);
export const chatFlagWriteLimiter = limiter('CHAT_FLAG_WRITE_RATE_LIMIT', 200, 'Too many changes in a short time. Please wait a few minutes.', byAccount);
export const chatFlagContentLimiter = limiter('CHAT_FLAG_CONTENT_RATE_LIMIT', 150, 'You’ve opened a lot of conversations in a short time. Please wait a few minutes.', byAccount);
export const chatFlagExportLimiter = limiter('CHAT_FLAG_EXPORT_RATE_LIMIT', 10, 'Too many exports or checks in a short time. Please wait an hour.', { ...byAccount, windowMs: 60 * 60_000 });

// COD checks (docs/COD_RISK.md): phone codes for COD orders (each order also has its own cooldown and hourly cap), and
// the checkout preview.
export const codVerificationLimiter = limiter(
  'COD_VERIFICATION_RATE_LIMIT',
  30,
  'Too many verification attempts. Please wait a few minutes and try again.',
);
export const codAnalyzeLimiter = limiter(
  'COD_RISK_ANALYZE_RATE_LIMIT',
  60,
  'Too many checks. Please wait a few minutes and try again.',
);
