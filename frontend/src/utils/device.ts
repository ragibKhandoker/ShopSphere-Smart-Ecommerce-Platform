import { Monitor, Smartphone, Tablet } from 'lucide-react';
import type { DeviceInfo } from '@shopsphere/shared';

// How the lists on the security page show a device.

export const DEVICE_ICONS = { desktop: Monitor, mobile: Smartphone, tablet: Tablet } as const;

// The API's words for what the browser didn't tell.
const known = (value: string) => !value.startsWith('Unknown');

/** "Chrome on Windows", as far as it is known. */
export const deviceName = ({ device: { browser, os } }: { device: DeviceInfo }) =>
  [browser, os].filter(known).join(' on ') || 'Unknown device';

/** "Windows PC", "Android phone", or '' when the system isn't known. */
export const deviceKind = ({ device: { os, type } }: { device: DeviceInfo }) => {
  if (os === 'macOS') return 'Mac';
  if (os === 'iOS') return type === 'tablet' ? 'iPad' : 'iPhone';
  if (os === 'ChromeOS') return 'Chromebook';
  if (!known(os)) return '';
  return `${os} ${type === 'desktop' ? 'PC' : type === 'tablet' ? 'tablet' : 'phone'}`;
};

/** "Chrome 140", or '' when unknown. */
export const browserText = ({ device, browserVersion }: { device: DeviceInfo; browserVersion: string }) =>
  known(device.browser) ? `${device.browser} ${browserVersion}`.trim() : '';

// "::ffff:203.0.113.5" (IPv4 written as IPv6) -> "203.0.113.5"; local addresses aren't worth showing.
export const displayIp = (ip: string) => {
  const clean = ip.replace(/^::ffff:/, '');
  return !clean || clean === '::1' || clean === '127.0.0.1' ? '' : clean;
};
