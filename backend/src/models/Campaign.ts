import type { CampaignStatus, CampaignType } from '@shopsphere/shared';
import mongoose from 'mongoose';

// A flash sale or other campaign (docs/CAMPAIGNS.md). Its products and their prices are in CampaignProduct.
// The stored status is moved on by the scheduler (services/campaignScheduler.ts), but whether a campaign
// runs is always worked out from startAt / endAt and the server's clock as well (statusAt below).

export const CAMPAIGN_TYPES = ['flash_sale', 'seasonal', 'festival', 'special', 'clearance', 'custom'] as const satisfies readonly CampaignType[];
export const CAMPAIGN_STATUSES = ['draft', 'scheduled', 'active', 'paused', 'completed', 'cancelled'] as const satisfies readonly CampaignStatus[];

/** Statuses in which a campaign gives its prices whenever the clock is inside its window. */
export const LIVE_STATUSES = ['scheduled', 'active'] as const;
/** Statuses that never change again. */
export const FINAL_STATUSES: readonly CampaignStatus[] = ['completed', 'cancelled'];

export const NAME_MAX = 120;
export const DESCRIPTION_MAX = 2000;
export const MAX_CAMPAIGN_PRODUCTS = 200;
/** The longest a campaign may run. */
export const MAX_CAMPAIGN_DAYS = 90;
export const HISTORY_KEPT = 50;

const historySchema = new mongoose.Schema(
  {
    status: { type: String, enum: CAMPAIGN_STATUSES, required: true },
    at: { type: Date, required: true },
    // Empty: the schedule moved it on.
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    note: { type: String, default: '' },
  },
  { _id: false },
);

const campaignSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: NAME_MAX },
    slug: { type: String, required: true, trim: true, lowercase: true },
    description: { type: String, default: '', maxlength: DESCRIPTION_MAX },
    bannerImage: { type: String, default: '' },
    // Set when the banner was uploaded here: deleted from storage when it is replaced.
    bannerFile: {
      type: new mongoose.Schema({ public_id: String, provider: { type: String, enum: ['cloudinary', 'local'] } }, { _id: false }),
      default: undefined,
    },
    campaignType: { type: String, enum: CAMPAIGN_TYPES, required: true },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    status: { type: String, enum: CAMPAIGN_STATUSES, required: true, default: 'draft' },
    productCount: { type: Number, default: 0, min: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    history: { type: [historySchema], default: [] },
    isDeleted: { type: Boolean, default: false },
  },
  { timestamps: true, optimisticConcurrency: true },
);

campaignSchema.index({ slug: 1 }, { unique: true });
// The scheduler: what has to start, and what has to end.
campaignSchema.index({ status: 1, startAt: 1 });
campaignSchema.index({ status: 1, endAt: 1 });
// The admin list, newest first.
campaignSchema.index({ isDeleted: 1, createdAt: -1 });

export interface CampaignTimes {
  status: CampaignStatus;
  startAt: Date;
  endAt: Date;
}

/** The status the campaign has at `now`, by the clock: also when the scheduler hasn't saved it yet. */
export const statusAt = ({ status, startAt, endAt }: CampaignTimes, now = new Date()): CampaignStatus => {
  if (status === 'draft' || status === 'cancelled' || status === 'completed') return status;
  if (endAt <= now) return 'completed';
  if (status === 'paused') return 'paused';
  return startAt <= now ? 'active' : 'scheduled';
};

/** Gives its prices right now. */
export const runsAt = (c: CampaignTimes, now = new Date()) => statusAt(c, now) === 'active';

export default mongoose.model('Campaign', campaignSchema);
