import mongoose from 'mongoose';

export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type PhotoType = (typeof PHOTO_TYPES)[number];
/** Largest stored photo. The browser shrinks photos to 400×400 before upload, which is far smaller. */
export const MAX_PHOTO_BYTES = 300 * 1024;

// A user's uploaded profile picture. Kept out of the User document so the image bytes
// aren't loaded with every user lookup; the user's `avatar` field holds the URL that serves it.
const profilePhotoSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    data: { type: Buffer, required: true },
    contentType: { type: String, enum: PHOTO_TYPES, required: true },
    size: { type: Number, required: true, max: MAX_PHOTO_BYTES },
  },
  { timestamps: true },
);

export default mongoose.model('ProfilePhoto', profilePhotoSchema);
