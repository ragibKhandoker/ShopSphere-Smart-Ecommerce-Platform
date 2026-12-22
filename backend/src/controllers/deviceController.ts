import type { DeviceChangedResponse, DeviceResponse, DevicesResponse, RevokeDevicesResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { getDevice, listDevices, removeDevice, revokeDevice, revokeOtherDevices, signOutDevice } from '../services/deviceService.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { clearRefreshCookie } from '../utils/refreshCookie.ts';
import { deviceRequest } from '../validators/deviceValidator.ts';

// The devices an account has signed in from (docs/DEVICES.md). All protected, and only the user's own.
//   GET    /api/v1/auth/devices
//   GET    /api/v1/auth/devices/:deviceId             with its sessions
//   POST   /api/v1/auth/devices/:deviceId/sign-out    ends its sessions; still recognised
//   POST   /api/v1/auth/devices/:deviceId/revoke      ... and no longer recognised
//   DELETE /api/v1/auth/devices/:deviceId             ... and gone from the list
//   POST   /api/v1/auth/devices/revoke-all            revokes every device except this one

const caller = (req: Request) => (req as Request & { user: AuthUser }).user;

const notFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'Device not found');

export const getDevices = async (req: Request, res: Reply<DevicesResponse>) => {
  const { id, sessionId } = caller(req);
  res.json({ success: true, data: { devices: await listDevices(id, sessionId) } });
};

export const getDeviceDetails = async (req: Request, res: Reply<DeviceResponse>) => {
  const { id, sessionId } = caller(req);
  const device = await getDevice(id, validated(req, deviceRequest).params.deviceId, sessionId);
  if (!device) return notFound(res);
  res.json({ success: true, data: { device } });
};

const change =
  (action: typeof revokeDevice, message: string) =>
  async (req: Request, res: Reply<DeviceChangedResponse>) => {
    const { id, sessionId } = caller(req);
    const result = await action(id, validated(req, deviceRequest).params.deviceId, sessionId);
    if (!result) return notFound(res);
    if (result.current) clearRefreshCookie(res);
    res.json({ success: true, message, data: result });
  };

export const signOutOneDevice = change(signOutDevice, 'Device signed out');
export const revokeOneDevice = change(revokeDevice, 'Device access revoked');
export const deleteDevice = change(removeDevice, 'Device removed');

export const revokeAllDevices = async (req: Request, res: Reply<RevokeDevicesResponse>) => {
  const { id, sessionId } = caller(req);
  const data = await revokeOtherDevices(id, sessionId);
  res.json({ success: true, message: 'Access revoked for all other devices', data });
};
