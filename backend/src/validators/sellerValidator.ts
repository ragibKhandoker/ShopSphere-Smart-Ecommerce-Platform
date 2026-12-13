import type { BusinessType, ReviewSellerRequest, UpdateShopRequest } from '@shopsphere/shared';
// Checks for the Seller Center (shop settings, lists) and the admin seller review.
import { shopNameError, shopSlug } from './authValidator.ts';

type Errors = Record<string, string>;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const oneLine = (v: unknown) => str(v).replace(/\s+/g, ' ');

export const BUSINESS_TYPES = ['individual', 'company'] as const satisfies readonly BusinessType[];
export const REVIEW_STATUSES = ['approved', 'rejected'] as const satisfies readonly ReviewSellerRequest['status'][];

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

  const data: UpdateShopRequest & { slug: string } = {
    shopName,
    slug: shopSlug(shopName),
    businessType: businessType as BusinessType,
    description,
  };
  return { data, errors };
};

// PATCH /api/admin/sellers/:id/status
export const validateSellerReview = (body: Record<string, unknown> = {}) => {
  const errors: Errors = {};
  const status = body.status as ReviewSellerRequest['status'];
  const reason = oneLine(body.reason);

  if (!(REVIEW_STATUSES as readonly unknown[]).includes(status)) errors.status = 'Status must be approved or rejected';
  // The seller sees this, so a rejection always says why.
  if (status === 'rejected') {
    if (reason.length < 5) errors.reason = 'Tell the seller why (at least 5 characters)';
    else if (reason.length > 300) errors.reason = 'Reason must be at most 300 characters';
  }
  const data: Required<ReviewSellerRequest> = { status, reason: status === 'rejected' ? reason : '' };
  return { data, errors };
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
