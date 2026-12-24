import type { ClosureDependency, PendingDeletionInfo } from './accountData.ts';
import type { PendingVerification } from './auth.ts';
import type { IsoDate } from './common.ts';
import type { CurrentPrice } from './order.ts';
import type { SellerStatus } from './user.ts';

/** Field name -> what is wrong with it, for showing next to the form's boxes. */
export type ValidationErrors = Record<string, string>;

/** Use one of these when no more precise code is needed. */
type GeneralCode =
  | 'VALIDATION_ERROR' // 400, with `errors`
  | 'INVALID_QUERY' // 400
  | 'BAD_REQUEST' // 4xx without a better name, e.g. a body that isn't JSON
  | 'FORBIDDEN' // 403
  | 'NOT_FOUND' // 404
  | 'UNSUPPORTED_API_VERSION' // 404: /api/v2/... and other versions this server doesn't have, with `supportedVersions`
  | 'CONFLICT' // 409
  | 'PAYLOAD_TOO_LARGE' // 413
  | 'RATE_LIMITED' // 429, with `retryAfter`
  | 'INTERNAL_ERROR'; // 500

/** 401 on a protected endpoint. The first three are fixed by a new access token. */
type SessionCode =
  | 'NO_TOKEN'
  | 'TOKEN_EXPIRED'
  | 'TOKEN_INVALID'
  | 'USER_NOT_FOUND'
  | 'ACCOUNT_DISABLED'
  | 'SESSION_REVOKED'
  | 'ACCOUNT_PENDING_DELETION' // 401 here; 403 with `pendingDeletion` when signing in
  | 'REFRESH_TOKEN_MISSING'
  | 'REFRESH_TOKEN_INVALID'
  | 'REFRESH_TOKEN_EXPIRED'
  | 'REFRESH_TOKEN_REUSED'
  | 'CSRF_REJECTED';

type SignInCode =
  | 'INVALID_CREDENTIALS' // with `attemptsLeft`
  | 'ACCOUNT_TEMPORARILY_LOCKED' // 423, with `lockedUntil` and `retryAfter`
  | 'EMAIL_NOT_VERIFIED' // with `verification`
  | 'NOT_ADMIN'
  | 'WRONG_ACCOUNT_TYPE' // 403: signed in under another account type than the account has
  | 'SELLER_DETAILS_REQUIRED' // 422: Google sign-in as a seller, but there is no account yet and no shop details were sent
  | 'PASSWORD_REQUIRED'
  | 'TWO_FACTOR_ALREADY_ENABLED'
  | 'TWO_FACTOR_NOT_ENABLED'
  | 'GOOGLE_SIGN_IN_FAILED'
  | 'GOOGLE_UNAVAILABLE';

/** Emailed codes: sign-up, email confirmation, password reset and two-step sign-in. */
type EmailCodeCode =
  | 'OTP_INVALID' // with `attemptsLeft`
  | 'OTP_EXPIRED'
  | 'OTP_USED'
  | 'OTP_LOCKED' // with `attemptsLeft`
  | 'OTP_COOLDOWN' // with `retryAfter`
  | 'OTP_LIMIT' // with `retryAfter`
  | 'SESSION_INVALID'
  | 'ACCOUNT_EXISTS'
  | 'SHOP_NAME_TAKEN'
  | 'EMAIL_ALREADY_VERIFIED'
  | 'EMAIL_SEND_FAILED'
  | 'EMAIL_UNAVAILABLE'
  | 'RESET_TOKEN_MISSING'
  | 'RESET_TOKEN_INVALID'
  | 'RESET_TOKEN_USED'
  | 'RESET_TOKEN_EXPIRED';

type CatalogCode =
  | 'PRODUCT_NOT_FOUND'
  | 'SITEMAP_NOT_FOUND'
  | 'INVALID_PRODUCT_ID'
  | 'PRODUCT_UNAVAILABLE'
  | 'PRODUCT_IN_STOCK' // 409: nothing to wait for (stock notifications)
  | 'STOCK_NOTIFICATION_LIMIT' // 409
  | 'PRICE_CHANGED' // with `prices`
  | 'DUPLICATE_SKU'
  | 'EDIT_CONFLICT'
  | 'SELLER_NOT_APPROVED' // with `sellerStatus`
  | 'CATEGORY_NOT_FOUND'
  | 'INVALID_CATEGORY_ID'
  | 'DUPLICATE_SLUG'
  | 'DUPLICATE_NAME'
  | 'INVALID_PARENT'
  | 'INVALID_TARGET'
  | 'CATEGORY_HAS_CHILDREN'
  | 'CATEGORY_HAS_PRODUCTS'
  | 'CATEGORY_IN_USE'
  | 'BRAND_NOT_FOUND'
  | 'INVALID_BRAND_ID'
  | 'BRAND_HAS_PRODUCTS' // with `productCount`
  | 'BRAND_IN_USE'
  | 'WISHLIST_FULL'
  | 'STORE_NOT_FOUND'
  | 'STORE_URL_TAKEN'
  | 'OWN_STORE'
  | 'NOT_PURCHASED';

/** Product and category photos. */
type UploadCode =
  | 'TOO_MANY_IMAGES'
  | 'IMAGE_TOO_LARGE'
  | 'EMPTY_IMAGE'
  | 'DUPLICATE_IMAGE'
  | 'IMAGE_DIMENSIONS'
  | 'UNSUPPORTED_IMAGE_TYPE'
  | 'UNEXPECTED_FILE'
  | 'INVALID_UPLOAD'
  | 'IMAGE_UPLOAD_FAILED'
  | 'STORAGE_UNAVAILABLE'
  | 'STORAGE_NOT_CONFIGURED';

type CouponCode =
  | 'COUPON_INVALID'
  | 'COUPON_NOT_YOURS'
  | 'COUPON_USED'
  | 'COUPON_DISABLED'
  | 'COUPON_EXPIRED'
  | 'COUPON_MIN_PURCHASE'
  | 'COUPON_NOT_STARTED'
  | 'COUPON_USED_UP'
  | 'COUPON_NOT_ELIGIBLE'
  | 'COUPON_NOT_APPLICABLE';

/** Account data download and account closing (docs/ACCOUNT_DATA.md). */
type AccountDataCode =
  | 'EXPORT_IN_PROGRESS' // 409: one export at a time
  | 'EXPORT_LIMIT' // 429, with `retryAfter`
  | 'EXPORT_NOT_READY' // 409
  | 'EXPORT_EXPIRED' // 410
  | 'CLOSURE_BLOCKED' // 409, with `dependencies`
  | 'CLOSURE_PENDING' // 409: already waiting to be deleted
  | 'RESTORE_TOKEN_INVALID' // 400: sign in again to get a new one
  | 'DELETION_NOT_RETRYABLE'; // 409

/** Flash sales and campaigns (docs/CAMPAIGNS.md). */
type CampaignCode =
  | 'CAMPAIGN_NOT_FOUND' // 404
  | 'CAMPAIGN_LOCKED' // 409: finished, cancelled or already started, so this can't change
  | 'CAMPAIGN_OVERLAP' // 409: a product is in another campaign at the same time, with `productId`
  | 'CAMPAIGN_HAS_ORDERS' // 409: only campaigns without orders can be deleted
  | 'INVALID_TRANSITION' // 409: e.g. resuming a campaign that isn't paused
  | 'CAMPAIGN_STOCK' // 409 at checkout: fewer left at the campaign price than asked, with `productId`
  | 'CAMPAIGN_LIMIT'; // 409 at checkout: more than this account may buy at the campaign price, with `productId`

/** Refer a friend (docs/REFERRALS.md). */
type ReferralCode =
  | 'REFERRAL_DISABLED' // 409
  | 'REFERRAL_CODE_INVALID' // 404
  | 'REFERRAL_SELF' // 400
  | 'REFERRAL_DUPLICATE' // 409: this customer's invitation is still open
  | 'REFERRAL_NOT_POSSIBLE' // 409: deliberately doesn't say why
  | 'REFERRAL_DAILY_LIMIT' // 429, with `retryAfter`
  | 'REFERRAL_EMAIL_LIMIT'; // 429: the address was sent enough invitations

/** Push notifications (docs/PUSH_NOTIFICATIONS.md). */
type PushCode =
  | 'PUSH_NOT_CONFIGURED' // 503: the server has no Firebase credentials
  | 'PUSH_NO_DEVICES'; // 409: nothing to send a test to

/** Admin Messages (docs/ADMIN_MESSAGES.md). */
type MessageCode =
  | 'MESSAGE_NOT_FOUND' // 404: also a message the signed-in account wasn't sent
  | 'MESSAGE_LOCKED' // 409: being sent or sent already, so this can't change
  | 'MESSAGE_NO_RECIPIENTS' // 422: nobody in the audience can receive it
  | 'MESSAGE_CONFIRM_REQUIRED'; // 400: sending needs { confirm: true }

/** The shopping assistant and the Help Center (docs/AI_TOOL_BASED_ANSWERS.md). */
type AssistantCode =
  | 'ASSISTANT_UNAVAILABLE' // 503: turned off, no AI credentials, or the AI service didn't answer in time
  | 'CONVERSATION_NOT_FOUND' // 404: also someone else's conversation
  | 'HELP_ARTICLE_NOT_FOUND' // 404: also a draft, for everyone but admins
  | 'HELP_SLUG_TAKEN' // 409: another article has this slug
  // Flagged chats (docs/FLAGGED_CHATS.md)
  | 'CHAT_FLAG_NOT_FOUND' // 404
  | 'CHAT_FLAG_CONFLICT' // 409: somebody else changed the flag, or it can't be done in its status
  | 'AUDIT_LOG_UNAVAILABLE' // 503: the access couldn't be recorded, so nothing was shown or changed
  // Legal pages and contact inquiries (docs/LEGAL_PAGES.md)
  | 'LEGAL_PAGE_NOT_FOUND' // 404: also a draft or archived page, for everyone but admins
  | 'LEGAL_PAGE_CONFLICT' // 409: changed by someone else meanwhile, a slug in use, or nothing to publish
  | 'POLICY_NOT_ACCEPTED' // 400: the sign-up lacks the current version of a policy
  | 'POLICY_VERSION_OUTDATED' // 409: a newer version was published
  | 'INQUIRY_NOT_FOUND' // 404
  | 'SEARCH_NOT_FOUND' // 404: feedback for a search that doesn't exist, is too old, or isn't the signed-in user's (docs/SEARCH_ANALYTICS.md)
  // Search evaluation suite (docs/ASSISTANT_EVALUATION.md)
  | 'EVALUATION_DISABLED' // 503: ASSISTANT_EVALUATION_ENABLED=false
  | 'EVALUATION_DATASET_NOT_FOUND' // 404
  | 'EVALUATION_CASE_NOT_FOUND' // 404
  | 'EVALUATION_RUN_NOT_FOUND' // 404
  | 'EVALUATION_BUSY' // 409: ASSISTANT_EVALUATION_MAX_CONCURRENT_RUNS runs are queued or running
  | 'EVALUATION_NO_CASES' // 409: the selection has no active cases
  | 'EVALUATION_RUN_NOT_FINISHED' // 409: a baseline needs a completed run with that strategy
  | 'BASELINE_WORSE' // 409: the run is worse than the current baseline; send force to save it anyway
  | 'INVALID_EXPECTED_PRODUCTS'; // 400: expected product ids that aren't products

/** Automatic listing moderation (docs/LISTING_MODERATION.md). */
type ModerationCode =
  | 'MODERATION_RULE_NOT_FOUND' // 404
  | 'MODERATION_RULE_PROTECTED' // 409: a built-in rule can't be deleted; a protected one needs a changeReason to be turned off or softened
  | 'MODERATION_RULE_EXISTS' // 409: another rule has this ruleId
  | 'MODERATION_LISTING_NOT_FOUND' // 404: no product, or no moderation record for it
  | 'MODERATION_STATE_CHANGED' // 409: the listing was checked or decided meanwhile; reload it
  | 'MODERATION_INVALID_PATTERN' // 400: a pattern that isn't a safe regular expression
  | 'MODERATION_JOB_NOT_FOUND' // 404: no such moderation job
  | 'MODERATION_JOB_CONFLICT' // 409: the job can't be retried / cancelled in its state, or another check of the listing is queued
  | 'MODERATION_RESUBMIT_NOT_ALLOWED' // 409: the listing can't be sent for another check now (status, or too soon)
  | 'PHOTO_MATCH_NOT_FOUND' // 404: no such copied-photo match
  | 'PHOTO_UNREADABLE' // 422: the photo couldn't be downloaded or isn't a valid JPG / PNG / WEBP image
  | 'PRICE_ANOMALY_NOT_FOUND' // 404: no such price alert
  | 'PRICE_REVIEW_CONFLICT' // 409: the listing changed while it was being reviewed
  | 'COD_RISK_NOT_FOUND' // 404: no such COD risk assessment
  | 'COD_REVIEW_CONFLICT' // 409: the assessment or its order changed while it was being reviewed
  | 'COD_VERIFICATION_NOT_REQUIRED' // 409: this order has no phone verification or confirmation to do
  | 'COD_VERIFICATION_UNAVAILABLE' // 503: codes can't be delivered right now (no SMS gateway or email)
  | 'IMAGE_HASHING_DISABLED' // 503: IMAGE_HASHING_ENABLED=false
  | 'HASH_REPROCESS_RUNNING'; // 409: a reprocessing run is already going on

/** Database maintenance (docs/DATABASE_MAINTENANCE.md). */
type MaintenanceCode =
  | 'BACKUP_NOT_FOUND' // 404
  | 'SCHEDULE_NOT_FOUND' // 404
  | 'RUN_NOT_FOUND' // 404
  | 'MAINTENANCE_BUSY' // 409: a backup, restore, clean-up or retention run is already going on
  | 'BACKUP_NOT_RESTORABLE' // 409: not completed and verified, or being restored
  | 'BACKUP_PROTECTED' // 409: protected backups can't be deleted
  | 'BACKUP_FILE_MISSING' // 410: the record is there, the file isn't
  | 'BACKUP_STORAGE_UNAVAILABLE' // 503: the chosen destination isn't set up
  | 'INSUFFICIENT_STORAGE' // 507: not enough free disk space for the backup
  | 'RESTORE_DISABLED' // 403: restores from the dashboard are off in production (DATABASE_RESTORE_ENABLED)
  | 'RESTORE_CONFIRMATION_FAILED' // 400: the typed id or the password didn't match
  | 'PREVIEW_REQUIRED' // 409: a clean-up needs a recent finished preview of the same task
  | 'TASK_REPORT_ONLY' // 409: this task only reports
  | 'TASK_DISABLED' // 409
  | 'MAINTENANCE_MODE'; // 503: the database is being restored; changes are paused

/** Every reason the API can give for refusing a request. */
export type ApiErrorCode =
  | GeneralCode
  | SessionCode
  | SignInCode
  | EmailCodeCode
  | CatalogCode
  | UploadCode
  | CouponCode
  | AccountDataCode
  | CampaignCode
  | ReferralCode
  | PushCode
  | MessageCode
  | MaintenanceCode
  | AssistantCode
  | ModerationCode;

/** Facts that come with certain codes. */
export interface ApiErrorDetails {
  errors?: ValidationErrors;
  /** UNSUPPORTED_API_VERSION: the versions that do exist, e.g. ["v1"]. */
  supportedVersions?: string[];
  /**
   * INTERNAL_ERROR: the id of the error report, when one was made (docs/MONITORING.md). Shown to the customer as
   * their reference, so support can find the exact report. Never present when nothing was reported.
   */
  reference?: string;
  /** Seconds to wait before trying again. */
  retryAfter?: number;
  /** Tries left for the emailed code, or for the password before sign-in is paused. */
  attemptsLeft?: number;
  /** ACCOUNT_TEMPORARILY_LOCKED: when the password can be tried again. */
  lockedUntil?: IsoDate;
  /** EMAIL_NOT_VERIFIED: what the code page needs. */
  verification?: PendingVerification;
  /** The product an order couldn't be placed for. */
  productId?: string;
  /** PRICE_CHANGED: what the products cost now. */
  prices?: CurrentPrice[];
  sellerStatus?: SellerStatus;
  childCount?: number;
  productCount?: number;
  /** ACCOUNT_PENDING_DELETION when signing in: how to cancel the deletion. */
  pendingDeletion?: PendingDeletionInfo;
  /** CLOSURE_BLOCKED: what has to be settled first. */
  dependencies?: ClosureDependency[];
}

/** The body of every failed request (status 400 and up). */
export interface ApiError extends ApiErrorDetails {
  success: false;
  code: ApiErrorCode;
  /** Written for the user: can be shown as it is. */
  message: string;
}
