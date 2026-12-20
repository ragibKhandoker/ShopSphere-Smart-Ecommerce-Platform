import type { CustomerGuideStep, CustomerGuideTask, GuideStep, GuideTask, GuideType, SellerGuideStep, SellerGuideTask } from '@shopsphere/shared';

// What the "How It Works" guides consist of, in order (docs/HOW_IT_WORKS.md). The texts are in the frontend:
// frontend/src/data/guides.ts.

const CUSTOMER_STEPS = ['account', 'discover', 'wishlist', 'cart', 'checkout', 'payment', 'track', 'feedback'] as const satisfies readonly CustomerGuideStep[];
const SELLER_STEPS = ['account', 'profile', 'products', 'inventory', 'orders', 'shipping', 'performance', 'reputation'] as const satisfies readonly SellerGuideStep[];
const CUSTOMER_TASKS = [
  'create-account',
  'explore-products',
  'save-to-wishlist',
  'add-to-cart',
  'place-order',
  'complete-payment',
  'track-order',
  'write-review',
] as const satisfies readonly CustomerGuideTask[];
const SELLER_TASKS = [
  'create-seller-account',
  'complete-profile',
  'add-product',
  'set-stock',
  'first-order',
  'process-order',
  'complete-delivery',
  'review-analytics',
] as const satisfies readonly SellerGuideTask[];

export const GUIDE_TYPES = ['customer', 'seller'] as const satisfies readonly GuideType[];
export const GUIDES: Record<GuideType, { steps: readonly GuideStep[]; tasks: readonly GuideTask[] }> = {
  customer: { steps: CUSTOMER_STEPS, tasks: CUSTOMER_TASKS },
  seller: { steps: SELLER_STEPS, tasks: SELLER_TASKS },
};
