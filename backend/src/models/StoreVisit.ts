import mongoose from 'mongoose';

/** Someone who comes back to a store within this long is still on the same visit. */
const VISIT_MINUTES = 30;

// "This visitor has been counted": deleted after half an hour. The visitor and the network are keyed
// hashes (utils/visitor.ts), so nothing here says who it was.
const storeVisitSchema = new mongoose.Schema({
  seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  visitor: { type: String, required: true },
  /** Guests only. */
  network: { type: String },
  visitedAt: { type: Date, default: Date.now, required: true },
});

storeVisitSchema.index({ seller: 1, visitor: 1 }, { unique: true });
storeVisitSchema.index({ seller: 1, network: 1 }, { partialFilterExpression: { network: { $type: 'string' } } });
storeVisitSchema.index({ visitedAt: 1 }, { expireAfterSeconds: VISIT_MINUTES * 60 });

export const StoreVisit = mongoose.model('StoreVisit', storeVisitSchema);

// How many visits a store had on a day. This is what is kept.
const storeDailyViewsSchema = new mongoose.Schema({
  seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  /** YYYY-MM-DD in Bangladesh. */
  day: { type: String, required: true },
  views: { type: Number, default: 0, min: 0 },
});

storeDailyViewsSchema.index({ seller: 1, day: 1 }, { unique: true });

export const StoreDailyViews = mongoose.model('StoreDailyViews', storeDailyViewsSchema);
