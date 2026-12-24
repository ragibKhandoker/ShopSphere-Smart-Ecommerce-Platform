// One place for every error React catches (docs/MONITORING.md): the error boundaries call logError(), it writes to the
// console and hands the error to the reporter, Sentry by default. Another service only needs setErrorReporter().

import { scrubText } from './scrub.ts';
import { reportError, type ReportContext } from './sentry.ts';

/** Sends an error to a monitoring service. Returns the report's id, or undefined when nothing was sent. */
export type ErrorReporter = (error: unknown, context: ReportContext) => string | undefined;

let reporter: ErrorReporter = reportError;
export const setErrorReporter = (next: ErrorReporter) => {
  reporter = next;
};

const newReference = () => `local-${Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => b.toString(16).padStart(2, '0')).join('')}`;

/**
 * Logs and reports an error. Returns the reference to show with it: the report's id, so support can find it. In
 * development without a report, a reference that is in the console. In production without a report: undefined, as a
 * reference that leads nowhere only costs the shopper time.
 */
export const logError = (error: unknown, context: ReportContext): string | undefined => {
  let reported: string | undefined;
  try {
    reported = reporter(error, context);
  } catch (err) {
    // A broken monitoring service must not break the error screen as well.
    console.warn('[monitoring] The error could not be reported:', err instanceof Error ? err.name : 'unknown');
  }
  const reference = reported ?? newReference();
  if (import.meta.env.DEV) {
    console.error(`[${context.area}] ${reference}`, error, context.componentStack ?? '');
    return reference;
  }
  // Anybody can open the console: what went wrong, without personal data and without the code's insides.
  const what = error instanceof Error ? `${error.name}: ${error.message}` : 'Unknown error';
  console.error(`[${context.area}] ${reference} ${scrubText(what).slice(0, 300)}`);
  return reported;
};
