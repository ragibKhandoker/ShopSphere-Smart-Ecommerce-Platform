import { useEffect, useState } from 'react';

// Runs an API call and tracks { data, loading, error }. Re-runs when deps change.
/**
 * @template T
 * @param {() => Promise<T>} fetcher
 * @param {unknown[]} [deps]
 * @returns {{ data: T | null; loading: boolean; error: string }}
 */
export default function useApi(fetcher, deps = []) {
  const [state, setState] = useState({ data: null, loading: true, error: '' });

  useEffect(() => {
    let cancelled = false;
    setState((s) => ({ ...s, loading: true, error: '' }));
    fetcher()
      .then((data) => !cancelled && setState({ data, loading: false, error: '' }))
      .catch((err) => !cancelled && setState({ data: null, loading: false, error: err.message }));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return state;
}
