import mongoose from 'mongoose';

// Fingerprints of one product photo (docs/COPIED_PHOTOS.md): one document per product and photo URL. Never the photo
// itself: hashes, size and where it is stored.
//
// It is also the queue of photos to hash: "pending" ones are claimed by one worker at a time (lockToken), retried on
// network trouble, and marked "failed" after IMAGE_HASH_MAX_ATTEMPTS.

export const IMAGE_HASH_STATUSES = ['pending', 'ok', 'failed'] as const;
/** original_upload: the bytes as uploaded (before Cloudinary resized them). stored_copy / remote: read back later. */
export const IMAGE_HASH_SOURCES = ['original_upload', 'stored_copy', 'remote'] as const;

const imageHashSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    // The seller of the product; null for ShopSphere's own products.
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // The photo inside the product (Product.images[]._id), when it has one.
    imageId: { type: String, default: '' },
    imageUrl: { type: String, required: true, maxlength: 2000 },
    storageProvider: { type: String, default: 'external' },
    storagePublicId: { type: String, default: '' },
    status: { type: String, enum: IMAGE_HASH_STATUSES, default: 'pending' },
    sha256: { type: String, default: null },
    perceptualHash: { type: String, default: null },
    differenceHash: { type: String, default: null },
    // pHashes of crop regions (image-hashing.service.ts CROP_REGIONS).
    cropHashes: { type: [String], default: [] },
    // Segments of the hashes, indexed: the first filter of a similarity search.
    buckets: { type: [String], default: [], select: false },
    hashVersion: { type: Number, default: null },
    hashSize: { type: Number, default: null },
    imageWidth: { type: Number, default: null },
    imageHeight: { type: Number, default: null },
    imageFormat: { type: String, default: null },
    imageBytes: { type: Number, default: null },
    lowDetail: { type: Boolean, default: false },
    source: { type: String, enum: [...IMAGE_HASH_SOURCES, null], default: null },
    // The queue.
    attempts: { type: Number, default: 0 },
    retryAt: { type: Date, default: () => new Date() },
    lockedUntil: { type: Date, default: null },
    lockToken: { type: String, default: null },
    // Why hashing failed (a short reason; never a stack trace).
    error: { type: String, default: null, maxlength: 300 },
    hashedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// One record per photo of a product.
imageHashSchema.index({ product: 1, imageUrl: 1 }, { unique: true });
// Exact copies.
imageHashSchema.index({ sha256: 1 }, { partialFilterExpression: { status: 'ok' } });
// Similar photos: candidates share a segment.
imageHashSchema.index({ buckets: 1, hashVersion: 1 }, { partialFilterExpression: { status: 'ok' } });
// The queue and maintenance.
imageHashSchema.index({ status: 1, retryAt: 1 });
imageHashSchema.index({ hashVersion: 1, status: 1 });
imageHashSchema.index({ seller: 1 });

export default mongoose.model('ImageHash', imageHashSchema);
