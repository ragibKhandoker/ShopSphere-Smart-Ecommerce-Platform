import { AlertCircle, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { readApiError } from '../../../utils/accountValidation.ts';
import { EmptyState } from '../../account/AccountPanel.tsx';

// The sections of the Store Analytics pages: each loads on its own, with a skeleton, an error and Try again.

export interface Section<T> {
  data: T | null;
  error: string;
  loading: boolean;
  reload: () => void;
}

/** One part of the page: loads on its own, so one failing call never blanks the others. */
export function useSection<T>(load: () => Promise<T>, key: string): Section<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const latest = useRef(0);
  const run = useCallback(async () => {
    const ticket = ++latest.current;
    setLoading(true);
    setError('');
    try {
      const res = await load();
      if (ticket === latest.current) setData(res);
    } catch (err) {
      if (ticket === latest.current) setError(readApiError(err).message);
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    run();
  }, [run]);
  return { data, error, loading, reload: run };
}

export function Retry({ title, section }: { title: string; section: Section<unknown> }) {
  return (
    <EmptyState
      icon={<AlertCircle size={24} />}
      title={`Couldn’t load ${title.toLowerCase()}`}
      action={
        <button type="button" className="btn btn--ghost btn--sm" onClick={section.reload}>
          <RefreshCw size={15} aria-hidden="true" /> Try again
        </button>
      }
    >
      {section.error}
    </EmptyState>
  );
}

/** A whole card: a skeleton the first time, a retry when it fails, else the card. */
export function SectionOr<T>({ section, title, height, quiet, children }: { section: Section<T>; title: string; height: number; quiet?: boolean; children: (data: T) => ReactNode }) {
  if (section.data) return <>{children(section.data)}</>;
  if (section.error) {
    if (quiet) return null;
    return (
      <div className="dash-card">
        <Retry title={title} section={section as Section<unknown>} />
      </div>
    );
  }
  return (
    <div className="dash-card dash-card--loading" aria-busy="true" aria-label={`Loading ${title.toLowerCase()}`}>
      <span className="skeleton" style={{ width: 180, height: 18, borderRadius: 6 }} />
      <span className="skeleton" style={{ width: '100%', height, borderRadius: 12 }} />
    </div>
  );
}

/** The inside of a card: skeleton rows, a retry, or the content. */
export function SectionBody<T>({ section, children }: { section: Section<T>; children: (data: T) => ReactNode }) {
  if (section.error && !section.data) return <Retry title="this list" section={section as Section<unknown>} />;
  if (!section.data)
    return (
      <div className="acc-skeleton-lines" aria-hidden="true">
        <span className="skeleton" />
        <span className="skeleton" />
        <span className="skeleton" />
      </div>
    );
  return <>{children(section.data)}</>;
}
