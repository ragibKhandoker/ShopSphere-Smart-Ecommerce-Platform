// Turns a User-Agent header into the short device description shown in "Where you're signed in",
// e.g. { browser: 'Chrome', os: 'Windows', type: 'desktop' }. Best effort, no dependencies.

export type DeviceType = 'desktop' | 'mobile' | 'tablet';

export interface DeviceInfo {
  browser: string;
  os: string;
  type: DeviceType;
}

const BROWSERS: [RegExp, string][] = [
  [/Edg(?:e|A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];

const SYSTEMS: [RegExp, string][] = [
  [/Windows/, 'Windows'],
  [/Android/, 'Android'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/CrOS/, 'ChromeOS'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Linux/, 'Linux'],
];

const first = (ua: string, list: [RegExp, string][], fallback: string) => list.find(([re]) => re.test(ua))?.[1] ?? fallback;

export const describeDevice = (userAgent: string): DeviceInfo => {
  const ua = userAgent || '';
  const type: DeviceType = /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))
    ? 'tablet'
    : /Mobi|iPhone|iPod/.test(ua)
      ? 'mobile'
      : 'desktop';
  return { browser: first(ua, BROWSERS, 'Unknown browser'), os: first(ua, SYSTEMS, 'Unknown system'), type };
};
