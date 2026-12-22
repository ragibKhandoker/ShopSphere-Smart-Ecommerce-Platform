import type { PushPayload, PushStatusResponse, PushTestResponse, RegisterPushDeviceResponse, UserRole } from '@shopsphere/shared';
import type { Request } from 'express';
import { isPushConfigured } from '../config/firebase.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { disableDevice, pushStatus, pushToUsers, registerDevice } from '../services/pushNotifications.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { describeDevice } from '../utils/userAgent.ts';
import { pushDeviceRequest, registerPushDeviceRequest } from '../validators/pushValidator.ts';

// Push notification devices of the signed-in account (docs/PUSH_NOTIFICATIONS.md). The account and its session
// always come from the access token: nobody can add a device to, or remove one from, someone else's account.

type Signed = Request & { user: { id: string; role: UserRole; sessionId: string } };
const me = (req: Request) => (req as Signed).user;

/** Where the account's notifications are, so a click on the test notification opens them. */
const inboxOf = (role: UserRole) => (role === 'seller' ? '/seller/notifications' : '/account/notifications');

/** A browser is named from what it says it is; the app names its own device. */
const nameOf = (req: Request, platform: 'web' | 'android', given?: string) => {
  if (given) return given;
  if (platform === 'android') return 'Android device';
  const { browser, os } = describeDevice(req.get('user-agent') ?? '');
  return `${browser} on ${os}`;
};

// GET /api/v1/notifications/push
export const getPushStatus = async (req: Request, res: Reply<PushStatusResponse>) => {
  const { id, sessionId } = me(req);
  res.json({ success: true, push: await pushStatus(id, sessionId) });
};

// POST /api/v1/notifications/push/devices   { token, platform, deviceName? }
export const postPushDevice = async (req: Request, res: Reply<RegisterPushDeviceResponse>) => {
  const { id, sessionId } = me(req);
  if (!isPushConfigured()) return fail(res, 503, 'PUSH_NOT_CONFIGURED', 'Push notifications are not set up on this site yet');
  const { token, platform, deviceName } = validated(req, registerPushDeviceRequest).body;
  const device = await registerDevice({ userId: id, sessionId, token, platform, deviceName: nameOf(req, platform, deviceName) });
  res.status(201).json({ success: true, device, push: await pushStatus(id, sessionId) });
};

// DELETE /api/v1/notifications/push/devices/:deviceId
export const deletePushDevice = async (req: Request, res: Reply<PushStatusResponse>) => {
  const { id, sessionId } = me(req);
  if (!(await disableDevice(id, validated(req, pushDeviceRequest).params.deviceId))) {
    return fail(res, 404, 'NOT_FOUND', 'This device no longer gets push notifications');
  }
  res.json({ success: true, push: await pushStatus(id, sessionId) });
};

// POST /api/v1/notifications/push/test   A test notification to the account's own devices.
export const postPushTest = async (req: Request, res: Reply<PushTestResponse>) => {
  const { id, role, sessionId } = me(req);
  if (!isPushConfigured()) return fail(res, 503, 'PUSH_NOT_CONFIGURED', 'Push notifications are not set up on this site yet');
  if (!(await pushStatus(id, sessionId)).devices.length) {
    return fail(res, 409, 'PUSH_NO_DEVICES', 'Turn on push notifications on this device first');
  }
  const payload: PushPayload = {
    notificationId: `test-${Date.now()}`,
    type: 'test',
    title: 'Push notifications are on',
    body: 'This is how ShopSphere will tell you about your orders and updates.',
    url: inboxOf(role),
    entityId: '',
  };
  const { sent, failed } = await pushToUsers([id], payload);
  const message = sent
    ? `Test notification sent to ${sent} device${sent === 1 ? '' : 's'}`
    : 'The test notification could not be delivered. Turn push notifications off and on again on this device.';
  res.json({ success: true, message, sent, failed });
};
