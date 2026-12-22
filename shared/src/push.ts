// /api/v1/notifications/push: browser and Android push notifications through Firebase Cloud Messaging
// (docs/PUSH_NOTIFICATIONS.md).
import type { ApiOk, IsoDate } from './common.ts';

export type PushPlatform = 'web' | 'android';

/** One browser or phone that gets this account's notifications. The token itself is never sent back. */
export interface PushDevice {
  id: string;
  platform: PushPlatform;
  /** "Chrome on Windows". */
  deviceName: string;
  /** Registered from the session making the request. */
  current: boolean;
  createdAt: IsoDate;
  /** Registered, or its token renewed. */
  lastUsedAt: IsoDate;
  lastSuccessAt: IsoDate | null;
  lastFailureAt: IsoDate | null;
}

export interface PushStatus {
  /** The server can send: Firebase is set up. */
  configured: boolean;
  /** Only the ones that are on. */
  devices: PushDevice[];
}

/** GET /notifications/push, and the answer of the changes. */
export type PushStatusResponse = ApiOk<{ push: PushStatus }>;

/** POST /notifications/push/devices. Also when the token was renewed: the same device is updated. */
export interface RegisterPushDeviceRequest {
  token: string;
  platform: PushPlatform;
  deviceName?: string;
}

/** POST /notifications/push/devices: the status, and which of the devices this is. */
export type RegisterPushDeviceResponse = ApiOk<{ push: PushStatus; device: PushDevice }>;

/** POST /notifications/push/test */
export type PushTestResponse = ApiOk<{ message: string; sent: number; failed: number }>;

/**
 * What every push message carries (FCM data, all strings). No personal details: the title and text are those of
 * the notification, and some kinds only say that there is something new.
 */
export interface PushPayload {
  notificationId: string;
  type: string;
  title: string;
  body: string;
  /** A page of this site, starting with "/". */
  url: string;
  /** The order or product it is about, '' for none. */
  entityId: string;
}
