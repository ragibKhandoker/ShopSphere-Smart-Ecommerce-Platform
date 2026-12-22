// Where the sign-in lives in the browser.
//
// - Access token (15 minutes): in memory only, never in localStorage / sessionStorage, so a
//   script that reads storage can't take it, and it is gone when the tab closes or reloads.
// - Refresh token: an httpOnly cookie set by the server. JavaScript can't read it at all; the
//   browser sends it to /api/v1/auth/refresh, which hands out a new access token.

let current: string | null = null;

export const accessToken = {
  get: () => current,
  set: (token: string) => {
    current = token;
  },
  clear: () => {
    current = null;
  },
};

// A flag (not a secret) meaning "this browser signed in and may hold a refresh cookie", so
// visitors who never signed in don't make a refresh call on every page load.
const HINT_KEY = 'ss_session';
// The previous version kept a 7-day JWT here.
const LEGACY_KEY = 'ss_token';

// Storage access can throw (privacy modes, blocked storage).
const safe = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

export const sessionHint = {
  has: () => safe(() => localStorage.getItem(HINT_KEY) === '1', false),
  set: () => safe(() => localStorage.setItem(HINT_KEY, '1'), undefined),
  clear: () => safe(() => localStorage.removeItem(HINT_KEY), undefined),
};

safe(() => {
  localStorage.removeItem(LEGACY_KEY);
  sessionStorage.removeItem(LEGACY_KEY);
}, undefined);
