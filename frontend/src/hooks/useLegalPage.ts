import type { LegalPage } from '@shopsphere/shared';
import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../api/client.ts';
import { legalApi } from '../api/legalApi.ts';
import { readApiError } from '../utils/accountValidation.ts';

type State = { status: 'loading' } | { status: 'ready'; page: LegalPage } | { status: 'unpublished' } | { status: 'error'; message: string };

/** One published legal page (docs/LEGAL_PAGES.md). `unpublished`: a draft, archived, or no such page. */
export default function useLegalPage(slug: string) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setState({ status: 'loading' });
    legalApi
      .page(slug)
      .then(({ page }) => alive && setState({ status: 'ready', page }))
      .catch((err) => alive && setState(err instanceof ApiError && err.status === 404 ? { status: 'unpublished' } : { status: 'error', message: readApiError(err).message }));
    return () => {
      alive = false;
    };
  }, [slug, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { state, retry };
}
