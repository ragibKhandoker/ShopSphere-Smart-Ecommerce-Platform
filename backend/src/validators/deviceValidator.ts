import * as z from 'zod';
import { idInUrl } from './commonValidator.ts';

// /api/v1/auth/devices/:deviceId   (an id that can't exist answers like one that doesn't, or is someone else's)
export const deviceRequest = {
  params: z.object({ deviceId: idInUrl('Device not found', 'NOT_FOUND', 404) }),
};
