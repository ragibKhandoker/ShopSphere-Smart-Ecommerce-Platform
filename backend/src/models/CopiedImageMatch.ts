import mongoose from 'mongoose';

// A photo of a listing that matched an existing photo (docs/COPIED_PHOTOS.md), and what an admin decided about it.
// One document per pair of photos: a new check of the same pair updates it, and a pair an admin already cleared
// (authorized / false positive) is not reported again.

export const PHOTO_MATCH_LEVELS = ['exact', 'high', 'potential'] as const;
export const PHOTO_MATCH_METHODS = ['sha256', 'phash', 'dhash', 'crop'] as const;
export const PHOTO_MATCH_RELATIONS = ['own', 'other_seller', 'store'] as const;
export const PHOTO_MATCH_STATUSES = ['open', 'authorized', 'false_positive', 'flagged', 'confirmed'] as const;
/** Decisions that clear a pair for good. */
export const CLEARED_STATUSES = ['authorized', 'false_positive'] as const;

const copiedImageMatchSchema = new mongoose.Schema(
  {
    // The listing that was checked.
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    imageHash: { type: mongoose.Schema.Types.ObjectId, ref: 'ImageHash', required: true },
    imageUrl: { type: String, required: true },
    sha256: { type: String, required: true },
    // The photo it matched.
    matchedProduct: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    matchedSeller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    matchedImageHash: { type: mongoose.Schema.Types.ObjectId, ref: 'ImageHash', required: true },
    matchedImageUrl: { type: String, required: true },
    matchedSha256: { type: String, required: true },
    level: { type: String, enum: PHOTO_MATCH_LEVELS, required: true },
    method: { type: String, enum: PHOTO_MATCH_METHODS, required: true },
    matchedBy: { type: [String], enum: PHOTO_MATCH_METHODS, default: [] },
    relation: { type: String, enum: PHOTO_MATCH_RELATIONS, required: true },
    similarityScore: { type: Number, required: true, min: 0, max: 100 },
    phashDistance: { type: Number, default: null },
    dhashDistance: { type: Number, default: null },
    cropDistance: { type: Number, default: null },
    status: { type: String, enum: PHOTO_MATCH_STATUSES, default: 'open' },
    // The admin's note (rejection reason, why it is authorized).
    note: { type: String, default: '', maxlength: 2000 },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    // The listing version it was found in (ListingModeration.rev).
    rev: { type: String, default: '' },
    detectedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

copiedImageMatchSchema.index({ imageHash: 1, matchedImageHash: 1 }, { unique: true });
copiedImageMatchSchema.index({ status: 1, detectedAt: -1 });
copiedImageMatchSchema.index({ product: 1, status: 1 });
// Pairs already cleared, by content (the same two files in other listings).
copiedImageMatchSchema.index({ sha256: 1, matchedSha256: 1, status: 1 });
copiedImageMatchSchema.index({ level: 1, detectedAt: -1 });

export default mongoose.model('CopiedImageMatch', copiedImageMatchSchema);
