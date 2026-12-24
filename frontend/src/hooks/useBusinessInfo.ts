import type { PublicBusinessInfo } from '@shopsphere/shared';
import { useEffect, useState } from 'react';
import { legalApi } from '../api/legalApi.ts';
import { store } from '../data/siteContent.js';

// The shop's contact details (docs/LEGAL_PAGES.md). An admin fills them in under Legal pages > Business details; until
// then the site's own (data/siteContent.js) are shown where they always were.

const EMPTY: PublicBusinessInfo = { contactEmail: '', contactPhone: '', contactAddress: '', supportHours: '', facebookUrl: '', instagramUrl: '', youtubeUrl: '', xUrl: '' };

// Asked once per visit, however many components show them.
let infoPromise: Promise<PublicBusinessInfo> | undefined;
let known: PublicBusinessInfo | null = null;
const listeners = new Set<(info: PublicBusinessInfo) => void>();

/** An admin saved new ones: the footer of the open page follows. */
export const setBusinessInfo = (info: PublicBusinessInfo) => {
  known = info;
  listeners.forEach((tell) => tell(info));
};

export default function useBusinessInfo() {
  const [info, setInfo] = useState(known);

  useEffect(() => {
    listeners.add(setInfo);
    if (known) setInfo(known);
    else {
      infoPromise ??= legalApi.businessInfo().then((res) => res.info);
      infoPromise.then(setBusinessInfo).catch(() => {
        infoPromise = undefined; // ask again next time
      });
    }
    return () => {
      listeners.delete(setInfo);
    };
  }, []);

  const confirmed = info ?? EMPTY;
  return {
    /** Only what an admin has filled in. */
    confirmed,
    loaded: info !== null,
    email: confirmed.contactEmail || store.email,
    hotline: confirmed.contactPhone || store.hotline,
    address: confirmed.contactAddress || store.address,
    hours: confirmed.supportHours,
  };
}

/** For href="tel:…". */
export const telOf = (phone: string) => `tel:${phone.replace(/[^+\d]/g, '')}`;
