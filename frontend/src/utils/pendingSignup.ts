import type { AccountType, PendingSignup, VerificationInfo } from '../types/account.ts';

// The sign-up waiting for its email code. Kept in sessionStorage (this tab only, cleared when
// it closes) so the code page survives a refresh. Holds no password and no code: just the
// email, the session ticket and display details.
const KEY = 'ss_pending_signup';

const safe = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

export const pendingSignup = {
  get(): PendingSignup | null {
    const raw = safe(() => sessionStorage.getItem(KEY), null);
    if (!raw) return null;
    const p = safe(() => JSON.parse(raw) as PendingSignup, null);
    return p && typeof p.email === 'string' && typeof p.ticket === 'string' ? p : null;
  },

  /** Store what register / resend / sign-in returned. Relative times become this clock's epoch ms. */
  save(
    info: VerificationInfo,
    details: { name: string; accountType: AccountType; shopName?: string },
  ): PendingSignup {
    const now = Date.now();
    const value: PendingSignup = {
      email: info.email,
      ticket: info.ticket,
      name: details.name,
      accountType: details.accountType,
      ...(details.shopName && { shopName: details.shopName }),
      expiresAt: now + info.expiresIn * 1000,
      resendAt: now + info.resendIn * 1000,
      maxAttempts: info.maxAttempts,
    };
    safe(() => sessionStorage.setItem(KEY, JSON.stringify(value)), undefined);
    return value;
  },

  /** Overwrite the stored sign-up (e.g. a new resend time from the server). */
  put(value: PendingSignup) {
    safe(() => sessionStorage.setItem(KEY, JSON.stringify(value)), undefined);
    return value;
  },

  clear() {
    safe(() => sessionStorage.removeItem(KEY), undefined);
  },
};
