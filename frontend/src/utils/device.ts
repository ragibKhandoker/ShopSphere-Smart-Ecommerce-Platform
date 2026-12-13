import { Monitor, Smartphone, Tablet } from 'lucide-react';
import type { DeviceInfo } from '@shopsphere/shared';

// How the lists on the security page show a device.

export const DEVICE_ICONS = { desktop: Monitor, mobile: Smartphone, tablet: Tablet } as const;

export const deviceName = ({ device }: { device: DeviceInfo }) => `${device.browser} on ${device.os}`;

// "::ffff:203.0.113.5" (IPv4 written as IPv6) -> "203.0.113.5"; local addresses aren't worth showing.
export const displayIp = (ip: string) => {
  const clean = ip.replace(/^::ffff:/, '');
  return !clean || clean === '::1' || clean === '127.0.0.1' ? '' : clean;
};
