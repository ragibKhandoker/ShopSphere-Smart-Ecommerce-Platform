import type { SetupProgress, StoreTaskKey } from '@shopsphere/shared';
import Product from '../models/Product.js';
import { setupProgress } from './setupProgress.ts';

// What a new seller still has to do before the shop is ready. To change the policy, edit STORE_TASKS.
// Required is what a shop can't sell without; the rest is what the shop form calls optional.

/** The part of a seller's document the checklist reads. */
export interface SetupShop {
  shopName?: string;
  logo?: { secure_url?: string } | null;
  description?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
  businessType?: string | null;
  category?: string | null;
  location?: string | null;
  status?: string;
}

interface StoreTask {
  key: StoreTaskKey;
  weight: number;
  required: boolean;
  isComplete: (shop: SetupShop, hasProduct: boolean) => boolean;
}

export const STORE_TASKS: StoreTask[] = [
  { key: 'storeName', weight: 15, required: true, isComplete: (s) => Boolean(s.shopName?.trim()) },
  { key: 'businessInformation', weight: 15, required: true, isComplete: (s) => Boolean(s.businessType) },
  { key: 'sellerVerification', weight: 15, required: true, isComplete: (s) => s.status === 'approved' },
  { key: 'firstProduct', weight: 15, required: true, isComplete: (_s, hasProduct) => hasProduct },
  { key: 'storeLogo', weight: 10, required: false, isComplete: (s) => Boolean(s.logo?.secure_url) },
  { key: 'storeDescription', weight: 10, required: false, isComplete: (s) => Boolean(s.description?.trim()) },
  { key: 'contactInformation', weight: 10, required: false, isComplete: (s) => Boolean(s.contactEmail || s.contactPhone) },
  { key: 'storeSettings', weight: 10, required: false, isComplete: (s) => Boolean(s.location && s.category) },
];

export const storeSetup = async (userId: string, shop: SetupShop): Promise<SetupProgress<StoreTaskKey>> => {
  const hasProduct = Boolean(await Product.exists({ seller: userId }));
  return setupProgress(STORE_TASKS.map(({ key, weight, required, isComplete }) => ({ key, weight, required, complete: isComplete(shop, hasProduct) })));
};
