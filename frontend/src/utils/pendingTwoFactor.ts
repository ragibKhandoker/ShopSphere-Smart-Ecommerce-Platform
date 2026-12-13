import type { TwoFactorChallengeInfo } from '@shopsphere/shared';
import type { PendingTwoFactor, SignInType, TwoFactorCode } from '../types/account.ts';

// The sign-in waiting for its email code. Kept in sessionStorage (this tab only, cleared when it closes)
// so the code page survives a refresh. Holds no password, code or access token: the challenge token opens
// nothing without the code.
const KEY = 'ss_pending_two_factor';

const safe = <T>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

/** The server's relative times as this clock's epoch ms. */
export const twoFactorCode = (info: TwoFactorChallengeInfo): TwoFactorCode => {
  const now = Date.now();
  return {
    challengeToken: info.challengeToken,
    email: info.email,
    codeLength: info.codeLength,
    expiresAt: now + info.expiresIn * 1000,
    resendAt: now + info.resendIn * 1000,
  };
};

export const pendingTwoFactor = {
  get(): PendingTwoFactor | null {
    const raw = safe(() => sessionStorage.getItem(KEY), null);
    if (!raw) return null;
    const p = safe(() => JSON.parse(raw) as PendingTwoFactor, null);
    return p && typeof p.challengeToken === 'string' && typeof p.email === 'string' ? p : null;
  },

  save(code: TwoFactorCode, signInType: SignInType): PendingTwoFactor {
    const value: PendingTwoFactor = { ...code, signInType };
    safe(() => sessionStorage.setItem(KEY, JSON.stringify(value)), undefined);
    return value;
  },

  clear() {
    safe(() => sessionStorage.removeItem(KEY), undefined);
  },
};
