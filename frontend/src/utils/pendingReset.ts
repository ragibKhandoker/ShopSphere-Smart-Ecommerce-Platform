import type { PendingReset, ResetCodeInfo } from '../types/account.ts';

// The password reset waiting for its emailed code. Kept in sessionStorage (this tab only,
// cleared when it closes) so the code page survives a refresh or a trip to the mail app.
// Holds only the email and the countdowns: never the code, never the reset token (that one
// stays in the page's memory).
const KEY = 'ss_pending_reset';

const safe = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

export const pendingReset = {
  get(): PendingReset | null {
    const raw = safe(() => sessionStorage.getItem(KEY), null);
    const p = raw ? safe(() => JSON.parse(raw) as PendingReset, null) : null;
    return p && typeof p.email === 'string' && typeof p.expiresAt === 'number' ? p : null;
  },

  /** Store what forgot-password returned. Relative times become this clock's epoch ms. */
  save(info: ResetCodeInfo): PendingReset {
    const now = Date.now();
    const value: PendingReset = {
      email: info.email,
      expiresAt: now + info.expiresIn * 1000,
      resendAt: now + info.resendIn * 1000,
      maxAttempts: info.maxAttempts,
    };
    return pendingReset.put(value);
  },

  put(value: PendingReset) {
    safe(() => sessionStorage.setItem(KEY, JSON.stringify(value)), undefined);
    return value;
  },

  clear() {
    safe(() => sessionStorage.removeItem(KEY), undefined);
  },
};
