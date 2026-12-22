// Error monitoring (Sentry), set up before anything else is loaded so Express, HTTP and MongoDB calls can be
// traced: `node --import ./src/instrument.ts server.js` (the start and dev scripts; docs/MONITORING.md).
//
// Without SENTRY_DSN this does nothing: the API runs exactly as before and nothing leaves the server. A broken
// setting never stops the server either: monitoring is left off and the reason is logged.

import 'dotenv/config';
import * as Sentry from '@sentry/node';
import { monitoringConfig, prepareEvent, scrubBreadcrumb, scrubSpan, type ScrubbableEvent } from './config/monitoring.ts';

/** The scrubbing reads and changes only the parts ScrubbableEvent names; the rest of the event is kept as it is. */
const prepare = <E,>(event: E): E | null => prepareEvent(event as unknown as ScrubbableEvent) as unknown as E | null;

const config = monitoringConfig();

if (config) {
  try {
    Sentry.init({
      dsn: config.dsn,
      environment: config.environment,
      release: config.release,
      debug: config.debug,
      // Accounts are reported by id and role only (services/monitoring.ts): nothing the SDK could fill in about who
      // they are, no cookies, no bodies, no database query values, and only harmless headers. config/monitoring.ts
      // scrubs what is left (emails, tokens, card and phone numbers) before anything is sent.
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: { request: { allow: ['user-agent', 'content-type', 'content-length', 'accept', 'origin', 'referer', 'x-request-id', 'api-version'] }, response: false },
        httpBodies: [],
        urlQueryParams: { deny: ['token', 'access_token', 'refresh_token', 'password', 'code', 'otp', 'secret', 'key', 'signature', 'email', 'q'] },
        databaseQueryData: false,
        stackFrameVariables: false,
      },
      tracesSampleRate: config.tracesSampleRate,
      // Health checks and saved pictures are polled constantly and say nothing about performance.
      ignoreSpans: [/\/health$/, /\/uploads\//, /\/users\/[^/]+\/photo$/],
      integrations: [
        // Background work (email worker, schedulers, MongoDB) reports failures with console.error: those become
        // events too, grouped by their "[area]" prefix (config/monitoring.ts).
        Sentry.captureConsoleIntegration({ levels: ['error'] }),
      ],
      maxBreadcrumbs: 50,
      beforeSend: (event) => prepare(event),
      beforeSendSpan: (span) => scrubSpan(span),
      beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
    });
    console.log(`📡 Error monitoring on (Sentry, ${config.environment}, ${config.release}, traces ${config.tracesSampleRate})`);
  } catch (err) {
    console.warn(`⚠️  Error monitoring left off: ${(err as Error).message}`);
  }
}
