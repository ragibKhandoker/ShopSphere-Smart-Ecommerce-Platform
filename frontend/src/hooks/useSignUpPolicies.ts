import type { LegalPageSummary } from '@shopsphere/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { legalApi } from '../api/legalApi.ts';

/** /privacy-policy shows the built-in notice until an admin publishes the full one. */
const PRIVACY = { path: '/privacy-policy', title: 'Privacy Policy' };

/**
 * What the box on the sign-up form stands for (docs/LEGAL_PAGES.md). `policies`: the published ones a new customer or
 * seller agrees to, sent and recorded with their version; empty while none is published. `shownPolicies`: the links.
 */
export default function useSignUpPolicies(isSeller: boolean) {
  const [pages, setPages] = useState<LegalPageSummary[]>([]);

  const reload = useCallback(() => {
    legalApi
      .list()
      .then((res) => setPages(res.pages))
      // The server still refuses a sign-up without them, and says why.
      .catch(() => {});
  }, []);
  useEffect(reload, [reload]);

  return useMemo(() => {
    const policies = pages.filter((p) => p.acceptedBy === 'everyone' || (isSeller && p.acceptedBy === 'sellers'));
    const shownPolicies: { path: string; title: string }[] = policies.some((p) => p.path === PRIVACY.path) ? policies : [...policies, PRIVACY];
    return { policies, shownPolicies, reload };
  }, [pages, isSeller, reload]);
}
