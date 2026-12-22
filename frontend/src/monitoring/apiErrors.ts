// Which failed API calls are reported to error monitoring, and which are only noted (docs/MONITORING.md).
//
// Reported: what a shopper can't fix and the shop should: 5xx answers, answers that aren't the API's JSON (a host's
// error page, a wrong VITE_API_URL), a path the API doesn't have (the app calling something that doesn't exist),
// an API version it no longer serves, and requests it couldn't read. Only noted, as a crumb in the trail sent
// with the next report: being offline, signed out, not allowed, rate limited, wrong input, things not found, and
// services the site has switched off (email, Google sign-in, push): those are answers the page shows.

import type { ApiErrorCode } from '@shopsphere/shared';
import { monitoringOn, reportError, trackApiFailure } from './sentry.ts';

/** The parts of ApiError (api/client.ts) read here, so this module doesn't import the client. */
export interface ObservedApiError extends Error {
  status: number;
  code?: ApiErrorCode;
  data: { reference?: string; message?: string };
  reference?: string;
}

/** 5xx answers that mean "switched off on this site" or "an outside service is down", not a bug. */
const EXPECTED_UNAVAILABLE = new Set<string>(['EMAIL_UNAVAILABLE', 'GOOGLE_UNAVAILABLE', 'PUSH_NOT_CONFIGURED', 'EMAIL_SEND_FAILED']);

/** /orders/65f1c0ffee0000000000abcd?page=2 -> /orders/:id: groups the same failure and keeps ids out of titles. */
export const routeOf = (path: string) =>
  path
    .split(/[?#]/)[0]
    .replace(/\/[0-9a-f]{24}(?=\/|$)/gi, '/:id')
    .replace(/\/\d+(?=\/|$)/g, '/:n')
    .replace(/\/[\w-]{20,}(?=\/|$)/g, '/:token');

export type ApiFailureKind = 'server' | 'unexpected-response' | 'missing-route' | 'unsupported-version' | 'bad-request' | null;

/** What kind of failure worth a report this is; null when it is an expected answer. */
export const classify = (status: number, code: string | undefined, message: string, isJson: boolean): ApiFailureKind => {
  if (status === 0) return null;
  if (!isJson) return status >= 500 || (status >= 200 && status < 300) || status === 404 ? 'unexpected-response' : null;
  if (status >= 500) return code && EXPECTED_UNAVAILABLE.has(code) ? null : 'server';
  if (code === 'UNSUPPORTED_API_VERSION') return 'unsupported-version';
  // The API's catch-all (errorMiddleware.notFound): no such path at all, unlike "no such product".
  if (status === 404 && code === 'NOT_FOUND' && message.startsWith('Not found: ')) return 'missing-route';
  if (status === 400 && code === 'BAD_REQUEST') return 'bad-request';
  return null;
};

/**
 * Called by api/client.ts for every failed call before the error is thrown. Reports it when it is worth it, and
 * then gives the shopper a reference: the API's own report id when it made one (it holds the server's side of
 * the story), else the browser's. No report, no reference.
 */
export const observeApiFailure = (err: ObservedApiError, method: string, path: string, isJson = true) => {
  const route = routeOf(path);
  trackApiFailure(method, route, err.status, err.code);
  const kind = classify(err.status, err.code, err.data.message ?? err.message, isJson);
  if (!kind) return err;

  const clientId = monitoringOn()
    ? reportError(err, {
        area: 'api',
        level: kind === 'bad-request' ? 'warning' : 'error',
        tags: { kind, method, route, status: err.status, code: err.code, backend_reference: err.data.reference },
        // One issue per endpoint and kind of failure, not one per message.
        fingerprint: ['api', kind, method, route, String(err.status)],
      })
    : undefined;
  const reference = err.data.reference ?? clientId;
  if (reference) {
    err.reference = reference;
    err.message = `${err.message} Reference: ${reference}`;
  }
  return err;
};
