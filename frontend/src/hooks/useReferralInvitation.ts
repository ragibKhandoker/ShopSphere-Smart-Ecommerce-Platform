import { useEffect, useState } from 'react';
import { ApiError } from '../api/client.ts';
import { referralApi } from '../api/referralApi.ts';
import type { ValidateReferralResponse } from '../types/referral.ts';
import { referralAttribution } from '../utils/referralAttribution.ts';

export type ReferralInvitation =
  | { status: 'none' | 'checking' | 'invalid' | 'unreachable' }
  | { status: 'valid'; offer: ValidateReferralResponse['offer'] };

const saved = (): ReferralInvitation => {
  const invitation = referralAttribution.get();
  return invitation ? { status: 'valid', offer: invitation.offer } : { status: 'none' };
};

/**
 * The friend's invitation on the sign-up page: `code` is from the link (?ref=…), '' without one. A valid one is
 * remembered, so it still counts when the visitor comes back later without the link.
 */
export default function useReferralInvitation(code: string) {
  const [invitation, setInvitation] = useState<ReferralInvitation>(() => (code ? { status: 'checking' } : saved()));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!code) {
      setInvitation(saved());
      return;
    }
    let stale = false;
    setInvitation({ status: 'checking' });
    referralApi
      .validate(code)
      .then((res) => {
        referralAttribution.save(res);
        if (!stale) setInvitation({ status: 'valid', offer: res.offer });
      })
      .catch((err) => {
        if (stale) return;
        const wrong = err instanceof ApiError && err.code === 'REFERRAL_CODE_INVALID';
        const before = saved();
        // An earlier invitation still counts.
        setInvitation(before.status === 'valid' ? before : { status: wrong ? 'invalid' : 'unreachable' });
      });
    return () => {
      stale = true;
    };
  }, [code, attempt]);

  return { invitation, retry: () => setAttempt((n) => n + 1) };
}
