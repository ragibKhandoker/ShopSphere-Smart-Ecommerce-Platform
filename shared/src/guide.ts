// /api/v1/guide: how far somebody is in the "How It Works" guides (docs/HOW_IT_WORKS.md).
import type { ApiOk, IsoDate } from './common.ts';

export type GuideType = 'customer' | 'seller';

/** The pages of each guide, in order. */
export type CustomerGuideStep = 'account' | 'discover' | 'wishlist' | 'cart' | 'checkout' | 'payment' | 'track' | 'feedback';
export type SellerGuideStep = 'account' | 'profile' | 'products' | 'inventory' | 'orders' | 'shipping' | 'performance' | 'reputation';

/** The checklist of each guide: things to do in the shop, not pages to read. */
export type CustomerGuideTask =
  | 'create-account'
  | 'explore-products'
  | 'save-to-wishlist'
  | 'add-to-cart'
  | 'place-order'
  | 'complete-payment'
  | 'track-order'
  | 'write-review';
export type SellerGuideTask =
  | 'create-seller-account'
  | 'complete-profile'
  | 'add-product'
  | 'set-stock'
  | 'first-order'
  | 'process-order'
  | 'complete-delivery'
  | 'review-analytics';

export type GuideStep = CustomerGuideStep | SellerGuideStep;
export type GuideTask = CustomerGuideTask | SellerGuideTask;

export interface GuideProgress {
  guideType: GuideType;
  /** From 1. */
  currentStep: number;
  /** Each step once, in the order of the guide. */
  completedSteps: GuideStep[];
  /** Of the steps. */
  completionPercentage: number;
  isCompleted: boolean;
  completedAt: IsoDate | null;
  /** Ticked by the person. */
  tickedTasks: GuideTask[];
  /** Seen in the account's own data (an order, a review…): nobody has to tick these, and nobody can untick them. */
  confirmedTasks: GuideTask[];
  /** null: nothing has been saved yet. */
  updatedAt: IsoDate | null;
}

/** GET /guide/progress/:guideType, and the answer of the other two. */
export type GuideProgressResponse = ApiOk<{ progress: GuideProgress }>;

/** PATCH /guide/progress/:guideType. At least one of them; what is left out stays as it is. */
export interface UpdateGuideProgressRequest {
  currentStep?: number;
  /** Added to the ones completed already. Only a reset takes them away. */
  completedSteps?: GuideStep[];
  /** true: ticked, false: no longer ticked. */
  tasks?: Partial<Record<GuideTask, boolean>>;
}
