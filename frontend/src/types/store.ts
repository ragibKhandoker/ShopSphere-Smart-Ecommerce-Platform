// Public stores and reviews: from the API contract (shared/src/store.ts), under the names this app uses.
export type { MyReview, PublicStore, Stars, StoreReview, StoreReviewQuery, StoreStats } from '@shopsphere/shared';

/** The parts of a store's page, in the URL as ?tab= (none for the products). */
export type StoreTab = 'products' | 'categories' | 'reviews' | 'about';
