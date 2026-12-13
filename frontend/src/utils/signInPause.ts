// The account whose password sign-in is paused after too many wrong passwords. Kept in sessionStorage (this
// tab only) so the countdown survives a refresh. Only for show: the server decides when it ends.
const KEY = 'ss_signin_pause';

export interface SignInPause {
  email: string;
  /** Epoch ms, in this browser's clock. */
  until: number;
}

const safe = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

export const signInPause = {
  get(): SignInPause | null {
    const raw = safe(() => sessionStorage.getItem(KEY), null);
    const p = raw ? safe(() => JSON.parse(raw) as SignInPause, null) : null;
    return p && typeof p.email === 'string' && p.until > Date.now() ? p : null;
  },

  save(email: string, retryAfterSeconds: number): SignInPause {
    const value = { email: email.trim().toLowerCase(), until: Date.now() + retryAfterSeconds * 1000 };
    safe(() => sessionStorage.setItem(KEY, JSON.stringify(value)), undefined);
    return value;
  },

  clear() {
    safe(() => sessionStorage.removeItem(KEY), undefined);
  },
};
