import { BlockList, isIP } from 'node:net';

// Roughly where an IP address is ("Dhaka, Bangladesh"), for the new-device email and the devices list.
//
// Off unless IP_LOCATION_URL is set, as it sends the visitor's IP address to another company. Any service
// works that answers GET with JSON holding the city and country (docs/DEVICES.md). Never throws, and is
// never waited for by a sign-in.

const TIMEOUT_MS = 3000;

const local = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
] as const) {
  local.addSubnet(net, bits, 'ipv4');
}
local.addSubnet('::', 127, 'ipv6'); // :: and ::1
local.addSubnet('fc00::', 7, 'ipv6');
local.addSubnet('fe80::', 10, 'ipv6');

/** "::ffff:203.0.113.5" (IPv4 written as IPv6) -> "203.0.113.5" */
export const plainIp = (ip: string) => ip.replace(/^::ffff:(?=\d+\.)/i, '');

export const isPublicIp = (ip: string) => {
  const version = isIP(ip);
  return version !== 0 && !local.check(ip, version === 6 ? 'ipv6' : 'ipv4');
};

const serviceUrl = (ip: string) => {
  const template = process.env.IP_LOCATION_URL?.trim();
  // https only: the address must not travel in the clear.
  return template?.startsWith('https://') && template.includes('{ip}') ? template.replace('{ip}', encodeURIComponent(ip)) : null;
};

const clean = (value: unknown) =>
  typeof value === 'string' ? value.replace(/[\p{C}<>]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60) : '';

const countryName = (value: string) =>
  /^[A-Z]{2}$/.test(value) ? (new Intl.DisplayNames(['en'], { type: 'region' }).of(value) ?? value) : value;

/** '' when it can't be told. */
export const locateIp = async (rawIp: string): Promise<string> => {
  const ip = plainIp(rawIp);
  const url = isPublicIp(ip) ? serviceUrl(ip) : null;
  if (!url) return '';
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error', headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('refused');
    const data = (await res.json()) as Record<string, unknown> | null;
    const country = countryName(clean(data?.country_name) || clean(data?.country));
    return [clean(data?.city), country].filter(Boolean).join(', ');
  } catch (err) {
    // Not the URL: it may hold an API key.
    console.warn('[devices] Location lookup failed:', (err as Error).name);
    return '';
  }
};
