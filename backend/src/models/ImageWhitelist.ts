import mongoose from 'mongoose';

// Photos any seller may use (docs/COPIED_PHOTOS.md): typically a manufacturer's official product photo. A listing photo
// that matches one is not reported. Matched by SHA-256 (the same file) or by pHash within IMAGE_HASH_HIGH_DISTANCE.

const imageWhitelistSchema = new mongoose.Schema(
  {
    sha256: { type: String, required: true },
    perceptualHash: { type: String, default: null },
    differenceHash: { type: String, default: null },
    hashVersion: { type: Number, required: true },
    // Where it was whitelisted from (for admins).
    imageUrl: { type: String, default: '' },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    note: { type: String, default: '', maxlength: 500 },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

imageWhitelistSchema.index({ sha256: 1 }, { unique: true });
imageWhitelistSchema.index({ perceptualHash: 1 });

export default mongoose.model('ImageWhitelist', imageWhitelistSchema);
