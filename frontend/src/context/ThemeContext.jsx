import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { hasConsent, subscribeConsent } from '../utils/consent.ts';

const STORAGE_KEY = 'shopsphere-theme';
const ThemeContext = createContext(null);

// Remembering the theme is optional ("functional" storage, docs/COOKIE_CONSENT.md): without that consent the
// choice applies to this visit only, and utils/consent.ts removes the key when the consent is withdrawn.
const readSaved = () => {
  if (!hasConsent('functional')) return null;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === 'dark' || saved === 'light' ? saved : null;
  } catch {
    return null; // storage can be blocked (private mode, iframes)
  }
};

const save = (theme) => {
  if (!hasConsent('functional')) return;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // ignore: the choice still applies for this visit
  }
};

const systemTheme = () =>
  window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

// Day / night mode. The inline script in index.html applies the same choice before
// React loads, so the page never flashes the wrong colours.
export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(() => readSaved() || systemTheme());
  // Until the user picks a theme themselves, follow the operating system.
  const [followSystem, setFollowSystem] = useState(() => !readSaved());

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#0b1120' : '#5B3DF5');
  }, [theme]);

  useEffect(() => {
    if (!followSystem || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e) => setTheme(e.matches ? 'dark' : 'light');
    mq.addEventListener('change', onChange);
    return () => {
      mq.removeEventListener('change', onChange);
    };
  }, [followSystem]);

  // A theme picked before functional consent is remembered from the moment the visitor allows it.
  useEffect(
    () =>
      subscribeConsent((next, previous) => {
        if (next?.functional && !previous?.functional && !followSystem) save(theme);
      }),
    [theme, followSystem],
  );

  const toggleTheme = useCallback(() => {
    const root = document.documentElement;
    // Animate colours only during the switch, not on every hover.
    root.classList.add('theme-switching');
    window.setTimeout(() => {
      root.classList.remove('theme-switching');
    }, 400);

    setFollowSystem(false);
    setTheme((current) => {
      const next = current === 'dark' ? 'light' : 'dark';
      save(next);
      return next;
    });
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, isDark: theme === 'dark', toggleTheme }}>{children}</ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside <ThemeProvider>');
  return ctx;
}
