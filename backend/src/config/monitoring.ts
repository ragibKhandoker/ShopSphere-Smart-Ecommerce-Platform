// Error monitoring settings (Sentry) and the scrubbing every report goes through (docs/MONITORING.md).
// No Sentry import here: plain functions on plain objects, so they can be tested without the SDK.
//
// Settings (backend/.env; all optional: without SENTRY_DSN nothing is sent and nothing changes):
//   SENTRY_DSN                  the project's DSN (Sentry > Project settings > Client keys). Never commit a real one.
//   SENTRY_ENVIRONMENT          the environment shown in Sentry. Default: APP_ENV, else NODE_ENV, else "development".
//   SENTRY_RELEASE              the release name. Default: shopsphere-api@<APP_VERSION | Render's commit | package version>.
//   SENTRY_TRACES_SAMPLE_RATE   the share of requests traced for performance, 0..1. Default: 0.1 in production, 1 elsewhere.
//   SENTRY_DEBUG                "true": the SDK logs what it does (setting up only).

import { readFileSync } from 'node:fs';

export interface MonitoringConfig {
  dsn: string;
  environment: string;
  release: string;
  tracesSampleRate: number;
  debug: boolean;
}

type Env = Record<string, string | undefined>;

const packageVersion = (): string => {
  try {
    return (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version?: string }).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
};

/** A number between 0 and 1, or the fallback when it is missing or not one. */
export const sampleRate = (value: string | undefined, fallback: number): number => {
  if (value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : fallback;
};

/** The settings, or null when monitoring is off (no DSN). */
export const monitoringConfig = (env: Env = process.env): MonitoringConfig | null => {
  const dsn = (env.SENTRY_DSN ?? '').trim();
  if (!dsn) return null;
  const environment = (env.SENTRY_ENVIRONMENT || env.APP_ENV || env.NODE_ENV || 'development').trim();
  // Render sets RENDER_GIT_COMMIT; a short commit is what CI uses for the frontend's release too.
  const version = (env.APP_VERSION || env.RENDER_GIT_COMMIT?.slice(0, 12) || packageVersion()).trim();
  return {
    dsn,
    environment,
    release: (env.SENTRY_RELEASE || `shopsphere-api@${version}`).trim(),
    tracesSampleRate: sampleRate(env.SENTRY_TRACES_SAMPLE_RATE, environment === 'production' ? 0.1 : 1),
    debug: env.SENTRY_DEBUG === 'true',
  };
};

// ---------------------------------------------------------------------------------------------------------
// Scrubbing. Reports carry an account's id and role, never who they are: no emails, names, phone numbers,
// addresses, passwords, tokens, cookies or request bodies (docs/MONITORING.md, "What is never sent").
// ---------------------------------------------------------------------------------------------------------

const FILTERED = '[Filtered]';

/** Header and field names whose values are secrets, whatever they hold. */
const SECRET_KEY = /pass(word)?|secret|token|auth|cookie|session|otp|credential|api[-_]?key|card|cvv|signature|phone|email|address/i;

const PATTERNS: [RegExp, string][] = [
  // JWTs (access and refresh tokens, Google ID tokens).
  [/\beyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]{6,}\b/g, '[jwt]'],
  // Bearer <anything>.
  [/\bBearer\s+[\w.~+/-]+=*/gi, 'Bearer [Filtered]'],
  // Email addresses.
  [/[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(\.[\w-]+)+/g, '[email]'],
  // Secret-looking query parameters: ?token=..., &password=..., &code=...
  [/([?&;](?:token|access_token|refresh_token|password|code|otp|secret|key|signature)=)[^&#\s]*/gi, `$1${FILTERED}`],
  // 11 or more digits, spaces and dashes allowed between them (card and phone numbers; dates and times stay).
  [/(?<![\w-])\+?(?:\d[ -]?){10,18}\d(?![\w-])/g, '[number]'],
];

/** The text with emails, tokens, secret query values and long numbers taken out. */
export const scrubText = (text: string): string => PATTERNS.reduce((out, [re, to]) => out.replace(re, to), text);

/** A copy of any JSON-like value with secret keys filtered and every string scrubbed. Depth-limited. */
export const scrubValue = (value: unknown, depth = 0): unknown => {
  if (typeof value === 'string') return scrubText(value);
  if (value === null || typeof value !== 'object') return value;
  if (depth > 6) return FILTERED;
  if (Array.isArray(value)) return value.map((v) => scrubValue(v, depth + 1));
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, SECRET_KEY.test(k) ? FILTERED : scrubValue(v, depth + 1)]),
  );
};

/** The parts of a Sentry event (and breadcrumb) read and changed here. */
export interface ScrubbableEvent {
  message?: string;
  logger?: string;
  fingerprint?: string[];
  user?: { id?: string | number; [key: string]: unknown } | null;
  request?: { url?: string; query_string?: unknown; headers?: Record<string, string>; cookies?: unknown; data?: unknown; [key: string]: unknown };
  exception?: { values?: { value?: string; type?: string }[] };
  breadcrumbs?: { message?: string; data?: Record<string, unknown>; category?: string }[];
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
}

/** Keeps only the id and role of the account. */
export const scrubUser = (user: ScrubbableEvent['user']): ScrubbableEvent['user'] =>
  user ? { ...(user.id !== undefined && { id: String(user.id) }), ...(typeof user.role === 'string' && { role: user.role }) } : user;

/** Headers worth having in a report; every other one is dropped. */
const KEPT_HEADERS = new Set(['user-agent', 'content-type', 'content-length', 'accept', 'origin', 'referer', 'x-request-id', 'api-version']);

export const scrubEvent = <E extends ScrubbableEvent>(event: E): E => {
  if (event.message) event.message = scrubText(event.message);
  if (event.user) event.user = scrubUser(event.user);
  if (event.request) {
    const { request } = event;
    if (request.url) request.url = scrubText(request.url);
    if (typeof request.query_string === 'string') request.query_string = scrubText(request.query_string);
    else if (request.query_string) request.query_string = scrubValue(request.query_string);
    if (request.headers) {
      request.headers = Object.fromEntries(
        Object.entries(request.headers)
          .filter(([name]) => KEPT_HEADERS.has(name.toLowerCase()))
          .map(([name, v]) => [name, scrubText(String(v))]),
      );
    }
    // Bodies hold passwords, addresses and messages; cookies hold sessions. Never sent.
    delete request.cookies;
    delete request.data;
  }
  for (const ex of event.exception?.values ?? []) if (ex.value) ex.value = scrubText(ex.value);
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map((b) => scrubBreadcrumb(b));
  if (event.extra) event.extra = scrubValue(event.extra) as Record<string, unknown>;
  if (event.contexts) event.contexts = scrubValue(event.contexts) as Record<string, unknown>;
  return event;
};

/** A performance span (streamed traces): its name and attributes scrubbed like an event's. */
export const scrubSpan = <S extends { name: string; attributes?: Record<string, unknown> }>(span: S): S => {
  span.name = scrubText(span.name);
  if (span.attributes) span.attributes = scrubValue(span.attributes) as S['attributes'];
  return span;
};

export const scrubBreadcrumb = <B extends { message?: string; data?: Record<string, unknown> }>(crumb: B): B => {
  if (crumb.message) crumb.message = scrubText(crumb.message);
  if (crumb.data) crumb.data = scrubValue(crumb.data) as Record<string, unknown>;
  return crumb;
};

// ---------------------------------------------------------------------------------------------------------
// console.error reports. The background work (emails, schedulers, MongoDB) reports its failures with
// console.error('[area] ...'); those become Sentry events (captureConsoleIntegration), grouped by the area.
// ---------------------------------------------------------------------------------------------------------

/** errorMiddleware logs every 500 as "[error] METHOD path:" and reports it itself, with the request: not twice. */
export const isDuplicateConsoleReport = (event: ScrubbableEvent): boolean =>
  event.logger === 'console' && /^\[error\] /.test(event.message ?? '');

/** "[email] Sending failed: ..." groups as console/email, whatever the details are. */
export const consoleFingerprint = (event: ScrubbableEvent): string[] | undefined => {
  if (event.logger !== 'console') return undefined;
  const area = /^\s*(?:\S+\s+)?\[([\w:.-]{1,40})\]/.exec(event.message ?? '')?.[1];
  return area ? ['console', area] : undefined;
};

/** What beforeSend does with each event: null drops it. */
export const prepareEvent = <E extends ScrubbableEvent>(event: E): E | null => {
  if (isDuplicateConsoleReport(event)) return null;
  const fingerprint = consoleFingerprint(event);
  if (fingerprint && !event.fingerprint) event.fingerprint = fingerprint;
  return scrubEvent(event);
};
