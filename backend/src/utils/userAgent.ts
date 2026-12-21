import type { DeviceInfo } from '@shopsphere/shared';

// Turns a User-Agent header into the short device description shown in "Where you're signed in",
// e.g. { browser: 'Chrome', os: 'Windows', type: 'desktop' }. Best effort, no dependencies.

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

/** The main version of the browser ("126"), or ''. */
export const browserVersion = (userAgent: string) =>
  /(?:Edg(?:e|A|iOS)?|OPR|SamsungBrowser|FxiOS|CriOS)\/(\d+)/.exec(userAgent)?.[1] ??
  /(?:Firefox|Chrome)\/(\d+)/.exec(userAgent)?.[1] ??
  /Version\/(\d+).*Safari\//.exec(userAgent)?.[1] ??
  '';

const first = (ua: string, list: [RegExp, string][], fallback: string) => list.find(([re]) => re.test(ua))?.[1] ?? fallback;

export const describeDevice = (userAgent: string): DeviceInfo => {
  const ua = userAgent || '';
  const type: DeviceInfo['type'] = /iPad|Tablet/.test(ua) || (/Android/.test(ua) && !/Mobile/.test(ua))
    ? 'tablet'
    : /Mobi|iPhone|iPod/.test(ua)
      ? 'mobile'
      : 'desktop';
  return { browser: first(ua, BROWSERS, 'Unknown browser'), os: first(ua, SYSTEMS, 'Unknown system'), type };
};

// Search engines, link previews, monitors, scripts and headless browsers: never counted in shop analytics
// (docs/PRODUCT_DISCOVERY_ANALYTICS.md). Best effort; repeats are also limited per visitor and network.
const BOT_RE =
  /bot\b|bot\/|crawl|spider|slurp|mediapartners|facebookexternalhit|embedly|quora link|whatsapp|telegram|discord|preview|lighthouse|pagespeed|pingdom|uptime|monitor|headless|phantom|puppeteer|playwright|selenium|curl\/|wget\/|python-|python\/|httpclient|okhttp|go-http|java\/|libwww|scrapy|axios\//i;

export const looksLikeBot = (userAgent: string | undefined) => Boolean(userAgent && BOT_RE.test(userAgent));

/** desktop, mobile or tablet, as describeDevice tells them. */
export const deviceTypeOf = (userAgent: string | undefined) => describeDevice(userAgent ?? '').type;
