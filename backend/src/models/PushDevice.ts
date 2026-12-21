import type { PushPlatform } from '@shopsphere/shared';
import mongoose from 'mongoose';

// A browser or phone that gets push notifications (services/pushNotifications.ts, docs/PUSH_NOTIFICATIONS.md).
// Kept apart from UserDevice, which recognises browsers at sign-in: a browser may sign in without ever allowing
// notifications, and a phone may allow them without being a browser.
//
// The token is Firebase's address of this one app install. It is unique: when somebody else signs in on the same
// browser and turns notifications on, the device moves to them. It belongs to the session it was registered in, so
// signing out (anywhere) stops it.

export const PUSH_PLATFORMS = ['web', 'android'] as const satisfies readonly PushPlatform[];
export const END_REASONS = ['disabled', 'signed_out', 'invalid_token', 'replaced', 'too_many'] as const;

export interface PushDeviceDoc {
  _id: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  token: string;
  platform: PushPlatform;
  deviceName: string;
  /** The session (refresh-token family) it was registered in. */
  sessionId: string;
  isActive: boolean;
  endedReason: (typeof END_REASONS)[number] | null;
  lastUsedAt: Date;
  lastSuccessAt: Date | null;
  lastFailureAt: Date | null;
  /** Firebase's error code of the last failure, never a message with details. */
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
}

const pushDeviceSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // Not loaded unless asked for: it is the key to this device's notifications.
    token: { type: String, required: true, unique: true, select: false, maxlength: 4096 },
    platform: { type: String, enum: PUSH_PLATFORMS, required: true },
    deviceName: { type: String, trim: true, maxlength: 80, default: '' },
    sessionId: { type: String, required: true },
    isActive: { type: Boolean, default: true },
    endedReason: { type: String, enum: [...END_REASONS, null], default: null },
    lastUsedAt: { type: Date, default: Date.now },
    lastSuccessAt: { type: Date, default: null },
    lastFailureAt: { type: Date, default: null },
    lastError: { type: String, maxlength: 80, default: null },
  },
  { timestamps: true },
);

pushDeviceSchema.index({ userId: 1, isActive: 1 });
// Switched-off devices are forgotten after a while.
pushDeviceSchema.index({ updatedAt: 1 }, { expireAfterSeconds: 90 * 86_400, partialFilterExpression: { isActive: false } });

export default mongoose.model('PushDevice', pushDeviceSchema);
