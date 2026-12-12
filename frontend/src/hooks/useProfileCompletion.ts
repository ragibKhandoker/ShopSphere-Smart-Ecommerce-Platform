import { useCallback, useEffect, useRef, useState } from 'react';
import { accountApi } from '../api/accountApi.ts';
import { useAuth } from '../context/AuthContext.jsx';
import type { ProfileCompletion } from '../types/account.ts';
import { readApiError } from '../utils/accountValidation.ts';

/**
 * How complete the signed-in user's profile is, worked out by the server. Loaded again whenever the
 * saved profile changes; call `refresh` after a change that isn't part of the user, e.g. an address.
 */
export default function useProfileCompletion() {
  const { user } = useAuth();
  const [completion, setCompletion] = useState<ProfileCompletion | null>(null);
  const [error, setError] = useState('');
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    // Two quick changes can be answered out of order: only the newest answer counts.
    const call = ++latest.current;
    try {
      const res = await accountApi.getCompletion();
      if (call !== latest.current) return;
      setCompletion(res);
      setError('');
    } catch (err) {
      if (call === latest.current) setError(readApiError(err).message);
    }
  }, []);

  useEffect(() => {
    if (user) refresh();
    return () => {
      latest.current += 1;
    };
  }, [user, refresh]);

  return { completion, error, refresh };
}
