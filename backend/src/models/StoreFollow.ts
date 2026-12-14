import mongoose from 'mongoose';

// A user follows a seller's store.
const storeFollowSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// The database itself refuses following twice.
storeFollowSchema.index({ user: 1, seller: 1 }, { unique: true });
storeFollowSchema.index({ seller: 1, createdAt: -1 });

export default mongoose.model('StoreFollow', storeFollowSchema);
