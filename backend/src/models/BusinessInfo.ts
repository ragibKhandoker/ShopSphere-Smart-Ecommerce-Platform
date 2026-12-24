import type { BusinessInfo as Info } from '@shopsphere/shared';
import mongoose from 'mongoose';

// The details and decisions only the shop's owner can give (docs/LEGAL_PAGES.md): one document. Empty until an admin
// fills them in; the site never makes one up.

export const BUSINESS_INFO_ID = 'business';

/** Every field, and how long it may be. */
export const BUSINESS_FIELDS: Record<keyof Info, number> = {
  contactEmail: 254,
  contactPhone: 40,
  contactAddress: 300,
  supportHours: 120,
  facebookUrl: 300,
  instagramUrl: 300,
  youtubeUrl: 300,
  xUrl: 300,
  businessIdentity: 300,
  privacyEmail: 254,
  governingLaw: 1000,
  returnShipping: 1000,
  nonReturnableItems: 2000,
  refundTiming: 1000,
  sellerPayoutTerms: 2000,
  prohibitedProducts: 4000,
};

const businessInfoSchema = new mongoose.Schema(
  {
    _id: { type: String, default: BUSINESS_INFO_ID },
    ...Object.fromEntries(Object.entries(BUSINESS_FIELDS).map(([name, maxlength]) => [name, { type: String, default: '', trim: true, maxlength }])),
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

export default mongoose.model('BusinessInfo', businessInfoSchema);
