import { useEffect, useState } from 'react';
import { couponApi } from '../api/couponApi.ts';
import type { WelcomeOffer } from '../types/coupon.ts';

// Asked once per visit, however many components show the offer.
let offerPromise: Promise<WelcomeOffer | null> | undefined;

/** The current offer for new members, as set by the admin. Null while loading or when there is none. */
export default function useWelcomeOffer() {
  const [offer, setOffer] = useState<WelcomeOffer | null>(null);

  useEffect(() => {
    let cancelled = false;
    offerPromise ??= couponApi.welcomeOffer().then((res) => res.offer);
    offerPromise
      .then((o) => !cancelled && setOffer(o))
      .catch(() => {
        offerPromise = undefined; // ask again next time
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return offer;
}
