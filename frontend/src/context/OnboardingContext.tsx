import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { onboardingApi } from '../api/onboardingApi.ts';
import type { OnboardingRole, OnboardingStatus, UpdateTourRequest } from '../types/onboarding.ts';
import { useAuth } from './AuthContext.jsx';
import { useNotifications } from './NotificationContext.tsx';
import { useShop } from './ShopContext.tsx';

// The first steps of the signed-in customer or seller (docs/ONBOARDING.md): how far they are, as the server says,
// and the tour while it runs. WelcomeModal, SiteTour and the cards on the dashboards show it.
//
// Nothing here may get in the way of the shop: when the server can't be reached, there is simply no dialog and no
// card, and a tour goes on without being saved.
interface OnboardingContextValue {
  /** null: not known (yet), or an admin. */
  status: OnboardingStatus | null;
  /** The first answer isn't there yet. */
  loading: boolean;
  /** The step of the tour that is open, from 1. null: no tour. */
  step: number | null;
  /** Goes on where it was left, or from the beginning. */
  startTour: () => void;
  goTo: (step: number) => void;
  /** 'paused': it can be taken up again. 'skipped': they don't want to see the rest. */
  closeTour: (how: 'paused' | 'skipped' | 'completed') => void;
  dismissWelcome: () => void;
  /** Puts the card on the dashboard away. "Setup checklist" in the menu brings it back. */
  hideWidget: () => void;
  refresh: () => void;
}

const OnboardingContext = createContext<OnboardingContextValue | null>(null);

export function OnboardingProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { arrivals } = useNotifications();
  const { notify } = useShop();
  const navigate = useNavigate();
  const { pathname, search, hash } = useLocation();

  const role: OnboardingRole | null = user && user.role !== 'admin' ? user.role : null;
  const owner = role ? user!.id : '';
  const [answer, setAnswer] = useState<{ owner: string; status: OnboardingStatus | null } | null>(null);
  const [step, setStep] = useState<number | null>(null);
  // What the previous account got is never shown to the next one.
  const known = answer?.owner === owner ? answer : null;
  const status = known?.status ?? null;
  const loading = Boolean(owner) && !known;

  const who = useRef(owner);
  who.current = owner;
  // One request after the other, so the answers arrive in the order in which things were done.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const ask = useCallback((call: () => Promise<{ onboarding: OnboardingStatus }>) => {
    const asked = who.current;
    const reply = queue.current.then(async () => {
      if (!asked || who.current !== asked) return false;
      try {
        const { onboarding } = await call();
        if (who.current === asked) setAnswer({ owner: asked, status: onboarding });
        return true;
      } catch {
        if (who.current === asked) setAnswer((a) => (a?.owner === asked ? a : { owner: asked, status: null }));
        return false;
      }
    });
    queue.current = reply;
    return reply;
  }, []);
  const refresh = useCallback(() => void ask(onboardingApi.status), [ask]);

  useEffect(() => setStep(null), [owner]);

  // Asked at sign-in, when the saved account changes, when something happened to it (a shop was approved), and on
  // the dashboards that show the checklist. Not on every page.
  const dashboard = pathname === '/account' || pathname === '/seller' ? pathname : '';
  useEffect(() => {
    if (owner) refresh();
  }, [owner, user, arrivals, dashboard, refresh]);

  const save = useCallback((change: UpdateTourRequest) => ask(() => onboardingApi.saveTour(change)), [ask]);
  /** The dialog is answered: gone at once, whenever the server knows it. */
  const welcomed = useCallback(() => setAnswer((a) => (a?.status ? { ...a, status: { ...a.status, showWelcome: false } } : a)), []);

  const tour = status?.tour;
  const startTour = useCallback(() => {
    if (!who.current) return;
    welcomed();
    const first = tour && !tour.completed ? tour.currentStep : 1;
    setStep(first);
    void (tour?.completed ? ask(onboardingApi.restartTour) : save({ currentStep: first }));
  }, [tour, ask, save, welcomed]);

  const goTo = useCallback(
    (next: number) => {
      setStep(next);
      void save({ currentStep: next });
    },
    [save],
  );

  const closeTour = useCallback(
    async (how: 'paused' | 'skipped' | 'completed') => {
      setStep(null);
      if (how === 'paused') return;
      const saved = await save(how === 'completed' ? { tourCompleted: true } : { skippedTour: true });
      if (!saved && who.current) notify('We couldn’t save that, so the tour may be offered again.', { title: 'No connection', variant: 'warning' });
      else if (saved && how === 'skipped') notify('“Site tour” in the menu of your account opens it again.', { title: 'Tour skipped', variant: 'info' });
    },
    [save, notify],
  );

  const dismissWelcome = useCallback(() => {
    welcomed();
    void ask(onboardingApi.welcomeSeen);
  }, [ask, welcomed]);

  const setWidget = useCallback(
    async (dismissed: boolean) => {
      const saved = await ask(() => onboardingApi.setWidget(dismissed));
      if (!saved && who.current) notify('Please try again in a moment.', { title: 'Couldn’t save that', variant: 'error' });
      else if (saved && dismissed) notify('“Setup checklist” in the menu of your account brings it back.', { title: 'Checklist hidden', variant: 'info' });
    },
    [ask, notify],
  );
  const hideWidget = useCallback(() => void setWidget(true), [setWidget]);

  // "?tour=start" and "?setup=open": links in notifications, emails and the menu. Taken out of the address, so that
  // reloading the page doesn't start it again.
  useEffect(() => {
    if (!user || loading) return;
    const params = new URLSearchParams(search);
    const wantsTour = params.get('tour') === 'start';
    const wantsSetup = params.get('setup') === 'open';
    if (!wantsTour && !wantsSetup) return;
    params.delete('tour');
    params.delete('setup');
    navigate({ pathname, search: params.toString(), hash: wantsSetup ? '#setup' : hash }, { replace: true });
    if (wantsTour) startTour();
    else void setWidget(false);
  }, [user, loading, pathname, search, hash, navigate, startTour, setWidget]);

  const value = useMemo<OnboardingContextValue>(
    () => ({ status, loading, step, startTour, goTo, closeTour, dismissWelcome, hideWidget, refresh }),
    [status, loading, step, startTour, goTo, closeTour, dismissWelcome, hideWidget, refresh],
  );
  return <OnboardingContext.Provider value={value}>{children}</OnboardingContext.Provider>;
}

export const useOnboarding = () => {
  const ctx = useContext(OnboardingContext);
  if (!ctx) throw new Error('useOnboarding must be used inside <OnboardingProvider>');
  return ctx;
};
