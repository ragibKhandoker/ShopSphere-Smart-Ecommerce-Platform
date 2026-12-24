// The visitor's cookie and storage consent (docs/COOKIE_CONSENT.md), usable anywhere: the API client, the
// recent searches and the script loader ask it before doing anything optional.
//
// The decision is kept in the first-party cookie ss_consent (no personal data: a random id, four choices, when,
// and the policy version). A missing, broken, expired or outdated cookie counts as "not decided": every optional
// category is off and the banner shows. Nothing optional happens before a decision.
import type { OptionalConsentCategory } from '@shopsphere/shared';
import { CONSENT_COOKIE, CONSENT_MAX_AGE_DAYS, CONSENT_VERSION } from '../config/consent.ts';

export type { OptionalConsentCategory };
export type ConsentChoices = Record<OptionalConsentCategory, boolean>;

export interface ConsentRecord extends ConsentChoices {
  consentId: string;
  necessary: true;
  /** ISO time of the decision. */
  consentTimestamp: string;
  consentVersion: string;
  /** The server has a copy (POST /api/v1/consent). Only for retrying; the cookie is what counts. */
  synced: boolean;
}

export type ConsentState = 'valid' | 'missing' | 'invalid' | 'expired' | 'outdated';

export const OPTIONAL_CATEGORIES: OptionalConsentCategory[] = ['functional', 'analytics', 'marketing'];
export const ALL_ON: ConsentChoices = { functional: true, analytics: true, marketing: true };
export const ALL_OFF: ConsentChoices = { functional: false, analytics: false, marketing: false };

const DAY_MS = 86_400_000;
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** A clock a few minutes fast must not make a fresh decision look like it comes from the future. */
const CLOCK_SKEW_MS = 10 * 60_000;

/** Storage that is optional: removed when functional consent is refused or withdrawn. shopsphere-theme: left by the former night mode. */
export const FUNCTIONAL_STORAGE_KEYS = ['shopsphere-theme', 'ss_recent_searches', 'ss_install_dismissed'] as const;

// ---------- The cookie ----------

const readCookie = (name: string) => {
  const part = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return part ? part.slice(name.length + 1) : null;
};

export const deleteCookie = (name: string) => {
  const host = location.hostname;
  // The same name may have been set for the host or its parent domain; expire every variant.
  for (const domain of ['', host, `.${host.split('.').slice(-2).join('.')}`]) {
    document.cookie = `${name}=; Max-Age=0; Path=/${domain ? `; Domain=${domain}` : ''}; SameSite=Lax`;
  }
};

const writeCookie = (record: ConsentRecord) => {
  const secure = location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${CONSENT_COOKIE}=${encodeURIComponent(JSON.stringify(record))}; Max-Age=${CONSENT_MAX_AGE_DAYS * 86_400}; Path=/; SameSite=Lax${secure}`;
};

/** Checks a stored record. Anything unexpected is "invalid", never trusted in part. */
export const checkRecord = (raw: string | null, now = Date.now()): { state: ConsentState; record: ConsentRecord | null } => {
  if (!raw) return { state: 'missing', record: null };
  let value: unknown;
  try {
    value = JSON.parse(decodeURIComponent(raw));
  } catch {
    return { state: 'invalid', record: null };
  }
  const r = value as Partial<ConsentRecord> | null;
  const at = typeof r?.consentTimestamp === 'string' ? Date.parse(r.consentTimestamp) : NaN;
  const shapeOk =
    !!r &&
    typeof r === 'object' &&
    typeof r.consentId === 'string' &&
    UUID_V4.test(r.consentId) &&
    r.necessary === true &&
    OPTIONAL_CATEGORIES.every((c) => typeof r[c] === 'boolean') &&
    typeof r.consentVersion === 'string' &&
    Number.isFinite(at) &&
    at <= now + CLOCK_SKEW_MS;
  if (!shapeOk) return { state: 'invalid', record: null };
  if (now - at > CONSENT_MAX_AGE_DAYS * DAY_MS) return { state: 'expired', record: null };
  if (r.consentVersion !== CONSENT_VERSION) return { state: 'outdated', record: null };
  return {
    state: 'valid',
    record: {
      consentId: r.consentId!.toLowerCase(),
      necessary: true,
      functional: r.functional!,
      analytics: r.analytics!,
      marketing: r.marketing!,
      consentTimestamp: new Date(at).toISOString(),
      consentVersion: r.consentVersion,
      synced: r.synced === true,
    },
  };
};

// ---------- The current decision ----------

type Listener = (next: ConsentRecord | null, previous: ConsentRecord | null) => void;
const listeners = new Set<Listener>();

const load = () => {
  if (typeof document === 'undefined') return { state: 'missing' as ConsentState, record: null };
  const result = checkRecord(readCookie(CONSENT_COOKIE));
  // A broken, expired or outdated cookie is removed: the visitor decides again.
  if (result.state !== 'valid' && result.state !== 'missing') deleteCookie(CONSENT_COOKIE);
  return result;
};

let { state, record: current } = load();

export const consentState = () => state;
export const getConsent = () => current;

/** necessary: always. The others: only after the visitor said yes, and until they say no. */
export const hasConsent = (category: OptionalConsentCategory | 'necessary') => category === 'necessary' || current?.[category] === true;

export const subscribeConsent = (listener: Listener) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

const newId = () =>
  typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : // Older browsers: the same format, from the same secure random source.
      '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16));

/** Optional storage goes as soon as its category is off. Necessary storage is never touched. */
const removeOptionalStorage = (choices: ConsentChoices) => {
  if (!choices.functional) {
    for (const key of FUNCTIONAL_STORAGE_KEYS) {
      try {
        localStorage.removeItem(key);
      } catch {
        /* storage blocked: there is nothing to remove */
      }
    }
  }
};

/** Saves a decision: the cookie first (it is what counts), then everyone who listens. Keeps this browser's id. */
export const decide = (choices: ConsentChoices): ConsentRecord => {
  const previous = current;
  const next: ConsentRecord = {
    consentId: previous?.consentId ?? newId(),
    necessary: true,
    functional: choices.functional === true,
    analytics: choices.analytics === true,
    marketing: choices.marketing === true,
    consentTimestamp: new Date().toISOString(),
    consentVersion: CONSENT_VERSION,
    synced: false,
  };
  writeCookie(next);
  current = next;
  state = 'valid';
  removeOptionalStorage(next);
  notify(previous);
  return next;
};

const notify = (previous: ConsentRecord | null) => {
  for (const listener of listeners) listener(current, previous);
};

/** The server has its copy of this decision now (the timestamp tells decisions of one browser apart). */
export const markSynced = (consentId: string, consentTimestamp: string) => {
  if (!current || current.consentId !== consentId || current.consentTimestamp !== consentTimestamp || current.synced) return;
  const previous = current;
  current = { ...current, synced: true };
  writeCookie(current);
  notify(previous);
};

const same = (a: ConsentRecord | null, b: ConsentRecord | null) =>
  a === b ||
  (!!a && !!b && a.consentId === b.consentId && a.consentTimestamp === b.consentTimestamp && a.synced === b.synced);

/** Reads the cookie again: another tab may have decided, or the decision may have expired meanwhile. */
export const refreshConsent = () => {
  const previous = current;
  const result = load();
  if (same(previous, result.record) && state === result.state) return;
  state = result.state;
  current = result.record;
  notify(previous);
};
