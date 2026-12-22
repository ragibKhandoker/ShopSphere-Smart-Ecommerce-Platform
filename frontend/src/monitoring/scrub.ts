// What every error report from the browser goes through before it is sent (docs/MONITORING.md, "What is never
// sent"). Reports name an account by id and role only: no emails, names, phone numbers, addresses, passwords,
// tokens, cookies, form contents or request bodies. The same rules as the API's (backend/src/config/monitoring.ts).

const FILTERED = '[Filtered]';

/** Field names whose values are secrets or personal, whatever they hold. */
const SECRET_KEY = /pass(word)?|secret|token|auth|cookie|session|otp|credential|api[-_]?key|card|cvv|signature|phone|email|address|full_?name|first_?name|last_?name/i;

const PATTERNS: [RegExp, string][] = [
  // The reference added to a message for the shopper (monitoring/apiErrors.ts) is the report's own id: not part
  // of what went wrong, and it would make every report's message different.
  [/\s*Reference: [0-9a-f]{32}\b/g, ''],
  // JWTs (access tokens, Google ID tokens).
  [/\beyJ[\w-]{6,}\.[\w-]{6,}\.[\w-]{6,}\b/g, '[jwt]'],
  [/\bBearer\s+[\w.~+/-]+=*/gi, 'Bearer [Filtered]'],
  // Email addresses.
  [/[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(\.[\w-]+)+/g, '[email]'],
  // Secret query values: ?token=..., &code=..., and what was searched (it can be anything a person typed).
  [/([?&;](?:token|access_token|refresh_token|password|code|otp|secret|key|signature|email|q|search)=)[^&#\s]*/gi, `$1${FILTERED}`],
  // 11 or more digits, spaces and dashes allowed between them (card and phone numbers; dates and times stay).
  [/(?<![\w-])\+?(?:\d[ -]?){10,18}\d(?![\w-])/g, '[number]'],
];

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

/** The parts of a Sentry event read and changed here. */
export interface ScrubbableEvent {
  message?: string;
  user?: { id?: string | number; role?: unknown; [key: string]: unknown } | null;
  request?: { url?: string; query_string?: unknown; headers?: Record<string, string>; cookies?: unknown; data?: unknown };
  exception?: { values?: { value?: string }[] };
  breadcrumbs?: { message?: string; data?: Record<string, unknown> }[];
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  transaction?: string;
}

export const scrubBreadcrumb = <B extends { message?: string; data?: Record<string, unknown> }>(crumb: B): B => {
  if (crumb.message) crumb.message = scrubText(crumb.message);
  if (crumb.data) crumb.data = scrubValue(crumb.data) as Record<string, unknown>;
  return crumb;
};

export const scrubEvent = <E extends ScrubbableEvent>(event: E): E => {
  if (event.message) event.message = scrubText(event.message);
  if (event.transaction) event.transaction = scrubText(event.transaction);
  if (event.user) {
    const { id, role } = event.user;
    event.user = { ...(id !== undefined && { id: String(id) }), ...(typeof role === 'string' && { role }) };
  }
  if (event.request) {
    if (event.request.url) event.request.url = scrubText(event.request.url);
    if (typeof event.request.query_string === 'string') event.request.query_string = scrubText(event.request.query_string);
    // The browser SDK only adds User-Agent and Referer; nothing else is wanted.
    if (event.request.headers) {
      const { 'User-Agent': ua, Referer: referer } = event.request.headers;
      event.request.headers = { ...(ua && { 'User-Agent': ua }), ...(referer && { Referer: scrubText(referer) }) };
    }
    delete event.request.cookies;
    delete event.request.data;
  }
  for (const ex of event.exception?.values ?? []) if (ex.value) ex.value = scrubText(ex.value);
  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);
  if (event.extra) event.extra = scrubValue(event.extra) as Record<string, unknown>;
  if (event.contexts) event.contexts = scrubValue(event.contexts) as Record<string, unknown>;
  return event;
};

/** A performance span: its name and attributes scrubbed the same way. */
export const scrubSpan = <S extends { name: string; attributes?: Record<string, unknown> }>(span: S): S => {
  span.name = scrubText(span.name);
  if (span.attributes) span.attributes = scrubValue(span.attributes) as S['attributes'];
  return span;
};
