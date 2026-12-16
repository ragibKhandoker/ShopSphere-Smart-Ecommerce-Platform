import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { consentApi } from '../api/consentApi.ts';
import {
  ALL_OFF,
  ALL_ON,
  decide,
  getConsent,
  markSynced,
  refreshConsent,
  subscribeConsent,
  type ConsentChoices,
  type ConsentRecord,
} from '../utils/consent.ts';
// Loaded for its side effect: optional scripts follow every change of consent from the first one.
import '../utils/consentScripts.ts';

// The visitor's cookie decision for React: the banner, the preferences panel and the footer link
// (docs/COOKIE_CONSENT.md). The decision itself lives in utils/consent.ts (the ss_consent cookie), so code
// outside React (the API client, the theme, recent searches) reads the same thing.
//
// Every decision is also sent to the API as an anonymous record for the admin totals. That copy may fail
// (offline, server down): the cookie remembers it is unsent, and it is sent again on the next visit, when the
// connection comes back or when the tab is opened again.
interface ConsentContextValue {
  /** null until the visitor decides (or after the decision expired or the policy changed). */
  consent: ConsentRecord | null;
  /** The choices to show: the saved ones, or all off when there are none (nothing is on by default). */
  choices: ConsentChoices;
  /** The preferences panel is open. */
  preferencesOpen: boolean;
  /** The banner shows: no decision yet and the panel isn't open. */
  bannerVisible: boolean;
  acceptAll: () => void;
  rejectOptional: () => void;
  save: (choices: ConsentChoices) => void;
  openPreferences: () => void;
  closePreferences: () => void;
}

const ConsentContext = createContext<ConsentContextValue | null>(null);

const subscribe = (onChange: () => void) => subscribeConsent(() => onChange());

export function ConsentProvider({ children }: { children: ReactNode }) {
  const consent = useSyncExternalStore(subscribe, getConsent, () => null);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const sending = useRef(false);

  // One request at a time, and always the latest decision: a quick second change is sent after the first.
  const sync = useCallback(async () => {
    if (sending.current) return;
    sending.current = true;
    try {
      for (let round = 0; round < 3; round += 1) {
        const record = getConsent();
        if (!record || record.synced) break;
        const { consentId, consentVersion: version, functional, analytics, marketing } = record;
        await consentApi.save({ consentId, version, functional, analytics, marketing });
        markSynced(consentId, record.consentTimestamp);
      }
    } catch {
      // Tried again later; what runs in this browser depends on the cookie only.
    } finally {
      sending.current = false;
    }
  }, []);

  useEffect(() => {
    if (consent && !consent.synced) sync();
  }, [consent, sync]);

  // Another tab may have decided meanwhile; an unsent decision is sent once the connection is back.
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState === 'visible') refreshConsent();
    };
    window.addEventListener('online', sync);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('online', sync);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [sync]);

  const save = useCallback((choices: ConsentChoices) => {
    decide(choices);
    setPreferencesOpen(false);
  }, []);
  const acceptAll = useCallback(() => save(ALL_ON), [save]);
  const rejectOptional = useCallback(() => save(ALL_OFF), [save]);
  const openPreferences = useCallback(() => setPreferencesOpen(true), []);
  const closePreferences = useCallback(() => setPreferencesOpen(false), []);

  const value = useMemo<ConsentContextValue>(
    () => ({
      consent,
      choices: consent ? { functional: consent.functional, analytics: consent.analytics, marketing: consent.marketing } : ALL_OFF,
      preferencesOpen,
      bannerVisible: !consent && !preferencesOpen,
      acceptAll,
      rejectOptional,
      save,
      openPreferences,
      closePreferences,
    }),
    [consent, preferencesOpen, acceptAll, rejectOptional, save, openPreferences, closePreferences],
  );

  return <ConsentContext.Provider value={value}>{children}</ConsentContext.Provider>;
}

export function useConsent() {
  const ctx = useContext(ConsentContext);
  if (!ctx) throw new Error('useConsent must be used inside <ConsentProvider>');
  return ctx;
}
