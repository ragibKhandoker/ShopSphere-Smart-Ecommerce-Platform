// Checks for the Seller Center (shop settings, lists) and the admin seller review.
import { shopNameError, shopSlug } from './authValidator.js';

type Errors = Record<string, string>;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const oneLine = (v: unknown) => str(v).replace(/\s+/g, ' ');

export const BUSINESS_TYPES = ['individual', 'company'] as const;
export const REVIEW_STATUSES = ['approved', 'rejected'] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

// PUT /api/seller/shop
export const validateShop = (body: Record<string, unknown> = {}) => {
  const errors: Errors = {};
  const shopName = oneLine(body.shopName);
  const businessType = body.businessType;
  const description = str(body.description);

  const nameError = shopNameError(shopName);
  if (nameError) errors.shopName = nameError;
  if (!(BUSINESS_TYPES as readonly unknown[]).includes(businessType)) errors.businessType = 'Choose individual or registered business';
  if (description.length > 500) errors.description = 'About your shop must be at most 500 characters';
  else if (/[<>{}$]/.test(description)) errors.description = 'About your shop contains invalid characters';

  return {
    data: { shopName, slug: shopSlug(shopName), businessType: businessType as string, description },
    errors,
  };
};

// PATCH /api/admin/sellers/:id/status
export const validateSellerReview = (body: Record<string, unknown> = {}) => {
  const errors: Errors = {};
  const status = body.status as ReviewStatus;
  const reason = oneLine(body.reason);

  if (!(REVIEW_STATUSES as readonly unknown[]).includes(status)) errors.status = 'Status must be approved or rejected';
  // The seller sees this, so a rejection always says why.
  if (status === 'rejected') {
    if (reason.length < 5) errors.reason = 'Tell the seller why (at least 5 characters)';
    else if (reason.length > 300) errors.reason = 'Reason must be at most 300 characters';
  }
  return { data: { status, reason: status === 'rejected' ? reason : '' }, errors };
};

/** ?page=&limit= with sane bounds. */
export const pageParams = (query: Record<string, unknown>, defaultLimit: number) => {
  const limit = Math.min(Math.max(Number(query.limit) || defaultLimit, 1), 50);
  const page = Math.max(Number(query.page) || 1, 1);
  return { limit, page, skip: (page - 1) * limit };
};

/** A value from a fixed list, or the default when absent. Returns null when invalid (-> 400). */
export const pickOption = <T extends string>(value: unknown, options: readonly T[], fallback: T): T | null => {
  if (value === undefined || value === '') return fallback;
  return typeof value === 'string' && (options as readonly string[]).includes(value) ? (value as T) : null;
};
