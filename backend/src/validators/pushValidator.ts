import type { RegisterPushDeviceRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { PUSH_PLATFORMS } from '../models/PushDevice.ts';
import { idInUrl, lineOfText } from './commonValidator.ts';

// Push notification devices of the signed-in account (/api/v1/notifications/push). Whose device it is always comes
// from the access token, never from the request.

/** What Firebase hands out: letters, digits and a few separators, never spaces or markup. */
const TOKEN_RE = /^[A-Za-z0-9_:\-.]+$/;
const TOKEN_MESSAGE = 'Invalid push token';

// POST /api/v1/notifications/push/devices
export const registerPushDeviceRequest = {
  body: z.strictObject({
    token: z.string(TOKEN_MESSAGE).trim().min(20, TOKEN_MESSAGE).max(4096, TOKEN_MESSAGE).regex(TOKEN_RE, TOKEN_MESSAGE),
    platform: z.enum(PUSH_PLATFORMS, { error: `Platform must be one of: ${PUSH_PLATFORMS.join(', ')}` }),
    deviceName: lineOfText('Device name', { max: 60 }).optional(),
  }) satisfies z.ZodType<RegisterPushDeviceRequest>,
};

// DELETE /api/v1/notifications/push/devices/:deviceId
export const pushDeviceRequest = { params: z.object({ deviceId: idInUrl('Invalid device id', 'BAD_REQUEST') }) };
