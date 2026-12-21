import type { PushDevice as PushDeviceView, PushPayload, PushPlatform, PushStatus, UserRole } from '@shopsphere/shared';
import type { Messaging, MulticastMessage } from 'firebase-admin/messaging';
import mongoose from 'mongoose';
import { firebaseMessaging, isPushConfigured } from '../config/firebase.ts';
import PushDevice, { type PushDeviceDoc } from '../models/PushDevice.ts';
import RefreshToken from '../models/RefreshToken.ts';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';

// Push notifications through Firebase Cloud Messaging (docs/PUSH_NOTIFICATIONS.md).
//
// They are one more way to deliver what is already in the inbox: notify() saves the notification first, and only
// then is it pushed, in the background. So a notification is in the account whether or not Firebase delivers it,
// it is pushed once (a second report of the same event saves nothing), and the settings that decide about the
// inbox decide about the push as well. Nothing here throws into the business operation.

type Id = mongoose.Types.ObjectId;

/** Firebase takes at most 500 tokens in one multicast. */
const BATCH = 500;
/** More than this many devices: the oldest is switched off. */
const MAX_DEVICES = 10;
const DAY_S = 86_400;
/** Firebase's codes for a token that will never work again. */
const DEAD_TOKEN = new Set(['messaging/registration-token-not-registered', 'messaging/invalid-registration-token', 'messaging/mismatched-credential']);
/** The Android app's channel (docs/PUSH_NOTIFICATIONS.md#android). */
export const ANDROID_CHANNEL = 'shopsphere_updates';

// ---------- The account's devices ----------

const view = (d: PushDeviceDoc, sessionId: string): BeforeJson<PushDeviceView> => ({
  id: String(d._id),
  platform: d.platform,
  deviceName: d.deviceName,
  current: d.sessionId === sessionId,
  createdAt: d.createdAt,
  lastUsedAt: d.lastUsedAt,
  lastSuccessAt: d.lastSuccessAt,
  lastFailureAt: d.lastFailureAt,
});

export const pushStatus = async (userId: string, sessionId: string): Promise<BeforeJson<PushStatus>> => {
  const devices = (await PushDevice.find({ userId, isActive: true }).sort({ lastUsedAt: -1 }).lean()) as unknown as PushDeviceDoc[];
  return { configured: isPushConfigured(), devices: devices.map((d) => view(d, sessionId)) };
};

interface Registration {
  userId: string;
  sessionId: string;
  token: string;
  platform: PushPlatform;
  deviceName: string;
}

/**
 * Turns notifications on for this device, or renews its token. The token decides which device it is: the same
 * browser registering again (a renewed token, another account signing in) updates that one device.
 */
export const registerDevice = async ({ userId, sessionId, token, platform, deviceName }: Registration) => {
  const now = new Date();
  const save = () =>
    PushDevice.findOneAndUpdate(
      { token },
      {
        $set: { userId: new mongoose.Types.ObjectId(userId), sessionId, platform, deviceName, isActive: true, endedReason: null, lastUsedAt: now, lastError: null },
        $setOnInsert: { lastSuccessAt: null, lastFailureAt: null },
      },
      { upsert: true, returnDocument: 'after' },
    ).lean() as unknown as Promise<PushDeviceDoc>;
  let doc: PushDeviceDoc;
  try {
    doc = await save();
  } catch (err) {
    // The same token registered twice at the same moment: now it is there.
    if ((err as { code?: number }).code !== 11000) throw err;
    doc = await save();
  }
  // The token this session had before was renewed: the old one is no address any more.
  await PushDevice.updateMany({ userId, sessionId, platform, isActive: true, _id: { $ne: doc._id } }, { $set: { isActive: false, endedReason: 'replaced' } });
  const extra = await PushDevice.find({ userId, isActive: true }).sort({ lastUsedAt: -1 }).skip(MAX_DEVICES).select('_id').lean();
  if (extra.length) await PushDevice.updateMany({ _id: { $in: extra.map((d) => d._id) } }, { $set: { isActive: false, endedReason: 'too_many' } });
  return view(doc, sessionId);
};

/** Only the account's own devices: someone else's is "not found". */
export const disableDevice = async (userId: string, deviceId: string) =>
  (await PushDevice.updateOne({ _id: deviceId, userId, isActive: true }, { $set: { isActive: false, endedReason: 'disabled' } })).matchedCount > 0;

// ---------- Sending ----------

export interface PushResult {
  sent: number;
  failed: number;
}
const NOTHING: PushResult = { sent: 0, failed: 0 };

const message = (platform: PushPlatform, tokens: string[], payload: PushPayload): MulticastMessage => {
  const data = { ...payload };
  if (platform === 'android') {
    return {
      tokens,
      data,
      android: {
        priority: 'high',
        ttl: DAY_S * 1000,
        notification: { title: payload.title, body: payload.body, channelId: ANDROID_CHANNEL, tag: payload.notificationId, clickAction: 'OPEN_SHOPSPHERE_LINK' },
      },
    };
  }
  // Data only: the site's service worker shows it (or the open page does), so a browser never shows it twice.
  return { tokens, data, webpush: { headers: { Urgency: 'high', TTL: String(DAY_S) } } };
};

/** Devices whose session has ended are switched off instead of being sent to. */
const stillSignedIn = async (devices: PushDeviceDoc[]) => {
  const sessions = [...new Set(devices.map((d) => d.sessionId))];
  const open = new Set(
    (await RefreshToken.distinct('family', { family: { $in: sessions }, revokedAt: null, expiresAt: { $gt: new Date() } })).map(String),
  );
  const ended = devices.filter((d) => !open.has(d.sessionId));
  if (ended.length) await PushDevice.updateMany({ _id: { $in: ended.map((d) => d._id) } }, { $set: { isActive: false, endedReason: 'signed_out' } });
  return devices.filter((d) => open.has(d.sessionId));
};

const sendBatch = async (messaging: Messaging, platform: PushPlatform, devices: PushDeviceDoc[], payload: PushPayload): Promise<PushResult> => {
  const now = new Date();
  let responses;
  try {
    ({ responses } = await messaging.sendEachForMulticast(message(platform, devices.map((d) => d.token), payload)));
  } catch (err) {
    // Firebase itself couldn't be reached: the devices are fine, the notification is in the inbox anyway.
    console.error('[push] not sent:', (err as { code?: string }).code ?? (err as Error).name);
    await PushDevice.updateMany({ _id: { $in: devices.map((d) => d._id) } }, { $set: { lastFailureAt: now, lastError: 'unavailable' } });
    return { sent: 0, failed: devices.length };
  }
  const writes = responses.map((r, i) => {
    const code = r.error?.code ?? 'unknown';
    const $set = r.success
      ? { lastSuccessAt: now, lastError: null }
      : DEAD_TOKEN.has(code)
        ? { isActive: false, endedReason: 'invalid_token', lastFailureAt: now, lastError: code.slice(0, 80) }
        : { lastFailureAt: now, lastError: code.slice(0, 80) };
    return { updateOne: { filter: { _id: devices[i]._id }, update: { $set } } };
  });
  await PushDevice.bulkWrite(writes, { ordered: false });
  const sent = responses.filter((r) => r.success).length;
  const dead = responses.filter((r) => !r.success && DEAD_TOKEN.has(r.error?.code ?? '')).length;
  if (responses.length - sent - dead) console.warn(`[push] ${responses.length - sent - dead} of ${responses.length} not delivered (${[...new Set(responses.flatMap((r) => (r.error ? [r.error.code] : [])))].join(', ')})`);
  return { sent, failed: responses.length - sent };
};

/** To every device of these accounts. Never throws. */
export const pushToUsers = async (userIds: readonly unknown[], payload: PushPayload): Promise<PushResult> => {
  if (!userIds.length || !isPushConfigured()) return NOTHING;
  try {
    const ids = [...new Set(userIds.map(String))].map((id) => new mongoose.Types.ObjectId(id));
    const found = (await PushDevice.find({ userId: { $in: ids }, isActive: true }).select('+token').lean()) as unknown as PushDeviceDoc[];
    if (!found.length) return NOTHING;
    const devices = await stillSignedIn(found);
    const messaging = devices.length ? await firebaseMessaging() : null;
    if (!messaging) return NOTHING;
    const total = { ...NOTHING };
    for (const platform of ['web', 'android'] as const) {
      const mine = devices.filter((d) => d.platform === platform);
      for (let i = 0; i < mine.length; i += BATCH) {
        const { sent, failed } = await sendBatch(messaging, platform, mine.slice(i, i + BATCH), payload);
        total.sent += sent;
        total.failed += failed;
      }
    }
    return total;
  } catch (err) {
    console.error('[push] failed:', (err as Error).message);
    return NOTHING;
  }
};

/** Everyone with this role, or everyone (null) who has a device. Only accounts that can sign in. */
export const pushToRole = async (role: UserRole | null, payload: PushPayload) => {
  const owners = (await PushDevice.distinct('userId', { isActive: true })) as Id[];
  const users = (await User.find({ _id: { $in: owners }, isActive: { $ne: false }, ...(role && { role }) }).select('_id').lean()).map((u) => u._id);
  return pushToUsers(users, payload);
};

// ---------- From the inbox ----------

/** Waiting pushes, so tests (and a shutdown) can wait for them. */
const running = new Set<Promise<unknown>>();
export const pushesSettled = () => Promise.all([...running]);

/** In the background: whatever called notify() doesn't wait for Firebase. */
export const pushInBackground = (userIds: readonly unknown[], payload: PushPayload) => {
  if (!isPushConfigured() || !userIds.length) return;
  const job = pushToUsers(userIds, payload).finally(() => running.delete(job));
  running.add(job);
};
