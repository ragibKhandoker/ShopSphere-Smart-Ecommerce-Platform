// Push notification devices of the signed-in account (docs/PUSH_NOTIFICATIONS.md). The server knows whose they
// are from the access token: there is no way to name another account here.
import type { PushStatusResponse, PushTestResponse, RegisterPushDeviceRequest, RegisterPushDeviceResponse } from '@shopsphere/shared';
import { request, send } from './client.ts';

export const pushApi = {
  status: () => request<PushStatusResponse>('/notifications/push'),
  register: (body: RegisterPushDeviceRequest) => send<RegisterPushDeviceResponse>('POST', '/notifications/push/devices', body),
  remove: (deviceId: string) => send<PushStatusResponse>('DELETE', `/notifications/push/devices/${encodeURIComponent(deviceId)}`),
  test: () => send<PushTestResponse>('POST', '/notifications/push/test'),
};
