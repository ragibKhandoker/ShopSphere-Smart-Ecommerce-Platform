// Error monitoring in the browser (Sentry; docs/MONITORING.md).
//
// Off unless VITE_SENTRY_DSN is set: then every function here does nothing, nothing is loaded from Sentry's
// servers, and the shop works exactly as before. On, it reports crashes (error boundaries), unexpected API
// failures (api/client.ts) and uncaught errors, with a trail of what the shopper did just before (breadcrumbs),
// the account's id and role only, and page-load and navigation timings for a share of visits.

import * as Sentry from '@sentry/react';
import { useEffect } from 'react';
import { createRoutesFromChildren, matchRoutes, useLocation, useNavigationType } from 'react-router-dom';
import { API_ORIGIN } from '../config/api.ts';
import { scrubBreadcrumb, scrubEvent, scrubSpan, type ScrubbableEvent } from './scrub.ts';

declare const __SENTRY_RELEASE__: string;

const env = import.meta.env;
const DSN = (env.VITE_SENTRY_DSN ?? '').trim();
const ENVIRONMENT = (env.VITE_APP_ENV || env.MODE || 'development').trim();
const RELEASE = typeof __SENTRY_RELEASE__ === 'string' ? __SENTRY_RELEASE__ : 'shopsphere-web@dev';

/** A number between 0 and 1, or the fallback when it is missing or not one. */
const rate = (value: string | undefined, fallback: number) => {
  if (value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : fallback;
};

let enabled = false;
export const monitoringOn = () => enabled;

/** Errors marked here were reported already (api/client.ts): an uncaught copy of them isn't sent again. */
const REPORTED = Symbol.for('shopsphere.reported');
export const markReported = (err: object) => Object.defineProperty(err, REPORTED, { value: true });
const wasReported = (err: unknown) => typeof err === 'object' && err !== null && REPORTED in err;

/** Failures that are expected and handled where they happen: never reports. */
const isExpected = (err: unknown): boolean => {
  if (!(err instanceof Error)) return false;
  // ApiError (api/client.ts): offline (0) and 4xx are answers the page shows, not bugs.
  const { status } = err as { status?: unknown };
  if ('errors' in err && 'data' in err && typeof status === 'number' && (status === 0 || (status >= 400 && status < 500))) return true;
  return err.name === 'AbortError';
};

/** Called once, before React draws anything (main.jsx). */
export const initMonitoring = () => {
  if (!DSN || enabled) return;
  try {
    Sentry.init({
      dsn: DSN,
      environment: ENVIRONMENT,
      release: RELEASE,
      integrations: [
        // Page loads and navigations, named by route (/product/:id), not by the URL a shopper opened.
        Sentry.reactRouterBrowserTracingIntegration({ useEffect, useLocation, useNavigationType, createRoutesFromChildren, matchRoutes }),
      ],
      tracesSampleRate: rate(env.VITE_SENTRY_TRACES_SAMPLE_RATE, ENVIRONMENT === 'production' ? 0.1 : 1),
      // Traces continue into the API (sentry-trace and baggage headers), and only there.
      tracePropagationTargets: API_ORIGIN ? [API_ORIGIN] : [/^\/api\//],
      // Nothing that says who a shopper is: id and role are set by setMonitoredUser, the rest is scrubbed.
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: { deny: ['token', 'code', 'otp', 'email', 'q', 'search', 'password', 'signature'] },
        stackFrameVariables: false,
      },
      maxBreadcrumbs: 50,
      // Noise that isn't the shop's: browser extensions, a resize warning every browser shows, cancelled requests.
      denyUrls: [/^chrome-extension:\/\//, /^moz-extension:\/\//, /^safari-(web-)?extension:\/\//],
      ignoreErrors: ['ResizeObserver loop limit exceeded', 'ResizeObserver loop completed with undelivered notifications', 'Non-Error promise rejection captured'],
      beforeSend(event, hint) {
        const err = hint.originalException;
        // Reports made here (reportError) carry an `area` tag and always go. The SDK's own catches of uncaught
        // errors don't: a copy of one already reported, or an expected failure nobody caught, is dropped.
        if (!event.tags?.area && (wasReported(err) || isExpected(err))) return null;
        return scrubEvent(event as unknown as ScrubbableEvent) as unknown as typeof event;
      },
      beforeSendSpan: (span) => scrubSpan(span),
      beforeBreadcrumb(crumb) {
        // Console and DOM text can hold whatever a shopper typed: only the event names are kept.
        if (crumb.category === 'console' && crumb.level !== 'error') return null;
        if (crumb.category?.startsWith('ui.input')) return null;
        return scrubBreadcrumb(crumb);
      },
    });
    enabled = true;
  } catch (err) {
    console.warn('[monitoring] Left off:', err);
  }
};

export interface ReportContext {
  /** Where it happened, e.g. "route", "app", "cart drawer", "api". Becomes the `area` tag. */
  area: string;
  level?: 'fatal' | 'error' | 'warning';
  tags?: Record<string, string | number | boolean | undefined>;
  extra?: Record<string, unknown>;
  /** React's component stack, from an error boundary. */
  componentStack?: string | null;
  /** How Sentry groups it into issues, when the message alone would group it wrongly. */
  fingerprint?: string[];
}

/**
 * Reports an error and returns the report's id, which the shopper may be shown as a reference. Undefined when
 * nothing was reported (monitoring off): then no reference is shown, since there would be nothing to find.
 */
export const reportError = (err: unknown, { area, level = 'error', tags = {}, extra, componentStack, fingerprint }: ReportContext): string | undefined => {
  if (!enabled) return undefined;
  const id = Sentry.withScope((scope) => {
    scope.setLevel(level);
    scope.setTag('area', area);
    for (const [k, v] of Object.entries(tags)) if (v !== undefined) scope.setTag(k, String(v));
    if (extra) scope.setExtras(extra);
    if (componentStack) scope.setContext('react', { componentStack });
    if (fingerprint) scope.setFingerprint(fingerprint);
    return Sentry.captureException(err);
  });
  if (err && typeof err === 'object') markReported(err);
  return id;
};

/** The signed-in account, by id and role only; null on sign-out. */
export const setMonitoredUser = (user: { id?: string; _id?: string; role?: string } | null | undefined) => {
  if (!enabled) return;
  const id = user?.id ?? user?._id;
  Sentry.setUser(id ? { id: String(id), ...(user?.role && { role: user.role }) } : null);
};

/**
 * One step of what the shopper did, kept in the trail sent with the next error: "viewed a product",
 * "added to cart". Ids, counts and amounts only: never names, addresses or anything typed.
 */
export const trackStep = (category: 'product' | 'cart' | 'wishlist' | 'checkout' | 'order' | 'auth' | 'account', message: string, data?: Record<string, string | number | boolean | undefined>) => {
  if (!enabled) return;
  Sentry.addBreadcrumb({ category: `shop.${category}`, message, level: 'info', ...(data && { data }) });
};

/** A crumb for a failed API call that isn't worth a report of its own (offline, a 4xx): context for the next one. */
export const trackApiFailure = (method: string, path: string, status: number, code?: string) => {
  if (!enabled) return;
  Sentry.addBreadcrumb({ category: 'api', type: 'http', level: status === 0 || status >= 500 ? 'error' : 'warning', data: { method, url: path, status_code: status, ...(code && { code }) } });
};

/** React Router's <Routes>, measuring navigations by route (App.jsx). The plain component while monitoring is off. */
export const monitoredRoutes = <R extends Parameters<typeof Sentry.wrapReactRouterRouting>[0]>(routes: R): R =>
  DSN ? Sentry.wrapReactRouterRouting(routes) : routes;
