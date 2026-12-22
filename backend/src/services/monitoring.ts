// Reporting to error monitoring (Sentry; docs/MONITORING.md). Everything here is a no-op while monitoring is
// off (no SENTRY_DSN, see src/instrument.ts), so callers never need to check.

import * as Sentry from '@sentry/node';
import type { Request } from 'express';
import type { UserRole } from '@shopsphere/shared';

export const monitoringOn = (): boolean => Sentry.isInitialized();

/**
 * The account behind the current request, by id and role only: never email, name or anything else that says
 * who they are. The SDK keeps one scope per request, so this never leaks into another visitor's reports.
 */
export const setMonitoredUser = (user: { id: string; role: UserRole } | null | undefined) => {
  if (!monitoringOn()) return;
  Sentry.setUser(user ? { id: String(user.id), role: user.role } : null);
};

/** Tags the request's scope with its id (X-Request-Id), so a report and the log line can be matched up. */
export const tagRequest = (requestId: string) => {
  if (!monitoringOn()) return;
  Sentry.setTag('request_id', requestId);
};

/**
 * Reports an unexpected server error (a 500) with what is known about the request: method, route, API version.
 * Returns the event id, which the visitor gets as their reference; undefined when nothing was reported.
 */
export const reportServerError = (err: unknown, req: Request): string | undefined => {
  if (!monitoringOn()) return undefined;
  const route = (req.baseUrl || '') + ((req.route as { path?: string } | undefined)?.path ?? '');
  return Sentry.withScope((scope) => {
    scope.setTag('http.method', req.method);
    if (route) scope.setTag('route', route);
    const version = /^\/api\/(v\d+)\//.exec(req.originalUrl)?.[1];
    scope.setTag('api_version', version ?? 'legacy');
    scope.setLevel('error');
    return Sentry.captureException(err);
  });
};

/** Something that went wrong without throwing, worth knowing about: e.g. an outside service refusing. */
export const reportProblem = (message: string, context: Record<string, string | number | boolean> = {}, level: 'warning' | 'error' = 'warning') => {
  if (!monitoringOn()) return undefined;
  return Sentry.withScope((scope) => {
    scope.setLevel(level);
    scope.setContext('details', context);
    return Sentry.captureMessage(message);
  });
};

/** Sends what is queued before the process exits (graceful shutdown). */
export const flushMonitoring = async (timeoutMs = 2000) => {
  if (!monitoringOn()) return;
  await Sentry.flush(timeoutMs).catch(() => false);
};
