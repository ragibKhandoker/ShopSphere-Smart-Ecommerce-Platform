import type { DeviceDetails, RecognizedDevice } from '@shopsphere/shared';
import crypto from 'node:crypto';
import type mongoose from 'mongoose';
import RefreshToken from '../models/RefreshToken.ts';
import User from '../models/User.js';
import UserDevice from '../models/UserDevice.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { intFromEnv } from '../utils/otp.ts';
import { browserVersion, describeDevice } from '../utils/userAgent.ts';
import { sendNewDeviceAlert, type AccountUser } from './accountNotifications.ts';
import { locateIp } from './ipLocation.ts';
import { hashToken, listSessions, liveTokens, revokeAllSessions, revokeDeviceSessions, type ClientInfo } from './sessionService.ts';

// Which browsers an account has signed in from (docs/DEVICES.md).
//
//   recognizeDevice()  at a sign-in, once it has fully succeeded: the device's row, new or known
//   reportNewDevice()  afterwards, in the background: looks up the place and emails the owner
//   the rest           the devices list on the security page
//
// A device is known by the token in its cookie (utils/deviceCookie.ts) and nothing else. The user agent
// can be anything the sender likes: it only describes the device.

type Id = mongoose.Types.ObjectId | string;

/** The least recently used make room. Keeps a browser that refuses cookies from filling the list. */
export const MAX_DEVICES = 30;

/** How long an unused device stays recognised. */
export const deviceTtlMs = () => intFromEnv('DEVICE_RETENTION_DAYS', 180, 30, 400) * 86_400_000;

interface DeviceDoc {
  _id: mongoose.Types.ObjectId;
  userAgent: string;
  ip: string;
  location: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
  revokedAt: Date | null;
}

/** What changes each time a device is used. */
const seen = (client: ClientInfo, now: Date) => ({
  lastSeenAt: now,
  expiresAt: new Date(now.getTime() + deviceTtlMs()),
  ip: client.ip,
  ...(client.userAgent && { userAgent: client.userAgent }),
});

const saveLocation = async (deviceId: Id, ip: string) => {
  const location = await locateIp(ip);
  // Only if the device hasn't moved on meanwhile.
  await UserDevice.updateOne({ _id: deviceId, ip }, { $set: { location } });
  return location;
};

/** The place belongs to the IP address, so it changes with it. In the background. */
const updateLocation = (before: DeviceDoc, ip: string) => {
  if (before.ip === ip) return;
  saveLocation(before._id, ip).catch((err) => console.error('[devices] Location not saved:', (err as Error).message));
};

export interface Recognized {
  deviceId: string;
  isNew: boolean;
  /** What the cookie has to hold from now on. */
  tokens: string[];
}

export const recognizeDevice = async (userId: Id, tokens: string[], client: ClientInfo): Promise<Recognized> => {
  const now = new Date();
  const hashes = tokens.map(hashToken);

  if (tokens.length) {
    const known = (await UserDevice.findOneAndUpdate(
      { user: userId, tokenHash: { $in: hashes }, revokedAt: null, expiresAt: { $gt: now } },
      { $set: seen(client, now) },
    ).lean()) as DeviceDoc | null;
    if (known) {
      updateLocation(known, client.ip);
      return { deviceId: known._id.toString(), isNew: false, tokens };
    }
  }

  // Tokens of this account that are revoked or expired are replaced, never made valid again.
  const dead = new Set<string>(tokens.length ? await UserDevice.distinct('tokenHash', { user: userId, tokenHash: { $in: hashes } }) : []);
  const token = crypto.randomBytes(32).toString('base64url');
  const device = await UserDevice.create({ ...seen(client, now), user: userId, tokenHash: hashToken(token), firstSeenAt: now });

  const tooMany = await UserDevice.find({ user: userId }).sort({ lastSeenAt: -1, _id: -1 }).skip(MAX_DEVICES).select('_id').lean();
  if (tooMany.length) await UserDevice.deleteMany({ _id: { $in: tooMany.map((d) => d._id) } });

  return { deviceId: device._id.toString(), isNew: true, tokens: [...tokens.filter((_, i) => !dead.has(hashes[i])), token] };
};

/** A session in use renews its access token about every 15 minutes: that is when its device was last active. */
export const touchDevice = async (deviceId: Id, client: ClientInfo) => {
  const before = (await UserDevice.findOneAndUpdate({ _id: deviceId, revokedAt: null }, { $set: seen(client, new Date()) }).lean()) as DeviceDoc | null;
  if (before) updateLocation(before, client.ip);
};

/** Emails the owner about a sign-in from a new device. Not awaited by the sign-in, and never throws. */
export const reportNewDevice = async (user: AccountUser, deviceId: string, client: ClientInfo) => {
  const at = new Date();
  try {
    const location = await saveLocation(deviceId, client.ip);
    const owner = (await User.findById(String(user._id)).select('+devicesRevokedAt').lean()) as { devicesRevokedAt?: Date | null } | null;
    await sendNewDeviceAlert(user, { ...client, location, at, revokedAt: owner?.devicesRevokedAt ?? null });
  } catch (err) {
    console.error('[devices] New device not reported:', (err as Error).message);
  }
};

// ---------- The devices list ----------

const currentDeviceId = async (sessionId: string) => {
  const token = (await RefreshToken.findOne({ family: sessionId, device: { $ne: null } }).select('device').lean()) as { device?: Id } | null;
  return token?.device?.toString() ?? null;
};

const signedInDevices = async (userId: Id) =>
  new Set((await RefreshToken.distinct('device', { ...liveTokens(userId), device: { $ne: null } })).map(String));

const deviceView = (d: DeviceDoc, current: string | null, signedIn: boolean): BeforeJson<RecognizedDevice> => ({
  id: d._id.toString(),
  device: describeDevice(d.userAgent),
  browserVersion: browserVersion(d.userAgent),
  ip: d.ip,
  location: d.location,
  firstSeenAt: d.firstSeenAt,
  lastSeenAt: d.lastSeenAt,
  status: d.revokedAt ? 'revoked' : 'trusted',
  signedIn,
  current: d._id.toString() === current,
});

/** The device of this session first, then the most recently used. */
export const listDevices = async (userId: Id, sessionId: string) => {
  const [devices, current, signedIn] = await Promise.all([
    UserDevice.find({ user: userId, expiresAt: { $gt: new Date() } }).sort({ lastSeenAt: -1 }).lean() as unknown as Promise<DeviceDoc[]>,
    currentDeviceId(sessionId),
    signedInDevices(userId),
  ]);
  return devices
    .map((d) => deviceView(d, current, signedIn.has(d._id.toString())))
    .sort((a, b) => Number(b.current) - Number(a.current));
};

// Everything below takes the owner's id: another user's device is simply not found (null).

export const getDevice = async (userId: Id, deviceId: string, sessionId: string): Promise<BeforeJson<DeviceDetails> | null> => {
  const device = (await UserDevice.findOne({ _id: deviceId, user: userId }).lean()) as DeviceDoc | null;
  if (!device) return null;
  const [current, sessions] = await Promise.all([currentDeviceId(sessionId), listSessions(userId, sessionId, deviceId)]);
  return { ...deviceView(device, current, sessions.length > 0), sessions };
};

/** From now on a sign-in that isn't recognised is reported, even if a similar one was earlier today. */
const noteRevocation = (userId: Id) => User.updateOne({ _id: userId }, { $set: { devicesRevokedAt: new Date() } }, { timestamps: false });

/** `current`: it was the device of `sessionId`, so the caller is signed out now. */
type Outcome = Promise<{ current: boolean } | null>;

const endSessions = async (userId: Id, deviceId: string, sessionId: string) => {
  const current = (await currentDeviceId(sessionId)) === deviceId;
  await revokeDeviceSessions(userId, deviceId);
  return { current };
};

/** Ends the device's sessions. It stays recognised. */
export const signOutDevice = async (userId: Id, deviceId: string, sessionId: string): Outcome =>
  (await UserDevice.exists({ _id: deviceId, user: userId })) ? endSessions(userId, deviceId, sessionId) : null;

/** Ends its sessions, and it is no longer recognised. It stays in the list, as revoked. */
export const revokeDevice = async (userId: Id, deviceId: string, sessionId: string): Outcome => {
  // Before its sessions: from here on its token is refused.
  const { modifiedCount } = await UserDevice.updateOne({ _id: deviceId, user: userId, revokedAt: null }, { $set: { revokedAt: new Date() } });
  if (modifiedCount) await noteRevocation(userId);
  return signOutDevice(userId, deviceId, sessionId);
};

/** The same, and it leaves the list. */
export const removeDevice = async (userId: Id, deviceId: string, sessionId: string): Outcome => {
  const { deletedCount } = await UserDevice.deleteOne({ _id: deviceId, user: userId });
  if (!deletedCount) return null;
  await noteRevocation(userId);
  return endSessions(userId, deviceId, sessionId);
};

/** Every device except this one. Sessions from before devices were tracked end too. */
export const revokeOtherDevices = async (userId: Id, sessionId: string) => {
  const current = await currentDeviceId(sessionId);
  const { modifiedCount } = await UserDevice.updateMany(
    { user: userId, revokedAt: null, ...(current && { _id: { $ne: current } }) },
    { $set: { revokedAt: new Date() } },
  );
  if (modifiedCount) await noteRevocation(userId);
  const sessionsRevoked = await revokeAllSessions(userId, 'device_revoked', sessionId);
  return { devicesRevoked: modifiedCount, sessionsRevoked };
};
