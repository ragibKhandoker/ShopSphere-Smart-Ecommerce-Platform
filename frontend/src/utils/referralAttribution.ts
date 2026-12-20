import type { ValidateReferralResponse } from '../types/referral.ts';

// The friend's invitation this browser came with, until somebody signs up here or it runs out. Kept in
// localStorage, as people often open the link today and sign up tomorrow. The token is signed by the server,
// which checks everything again at the sign-up: nothing in here decides who gets a reward.

const KEY = 'ss_referral';
type Saved = Pick<ValidateReferralResponse, 'token' | 'expiresAt' | 'offer'>;

export const referralAttribution = {
  get(): Saved | null {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null;
      if (typeof saved?.token === 'string' && saved.offer?.friendReward && Date.parse(saved.expiresAt) > Date.now()) return saved;
      localStorage.removeItem(KEY);
    } catch {
      // Storage is blocked or damaged: the sign-up works without it.
    }
    return null;
  },
  /** The newest link wins. */
  save({ token, expiresAt, offer }: Saved) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ token, expiresAt, offer }));
    } catch {
      // As above.
    }
  },
  clear() {
    try {
      localStorage.removeItem(KEY);
    } catch {
      // As above.
    }
  },
};
