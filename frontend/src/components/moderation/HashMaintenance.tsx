import type { HashReprocessScope, ImageHashStats } from '@shopsphere/shared';
import { AlertCircle, Loader2, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { moderationApi } from '../../api/moderationApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { when } from './moderationUi.tsx';

// Admin > Listing moderation > Photo index (docs/COPIED_PHOTOS.md): how many product photos have image hashes, and
// re-hashing them (missing ones, ones made by an older algorithm version, failed ones, or all) in the background.

const SCOPES: { scope: HashReprocessScope; label: string; hint: string }[] = [
  { scope: 'missing', label: 'Hash missing photos', hint: 'Photos added before detection was turned on.' },
  { scope: 'outdated', label: 'Update old versions', hint: 'Photos hashed by an older algorithm version.' },
  { scope: 'failed', label: 'Retry failed', hint: 'Photos that could not be read or downloaded.' },
  { scope: 'all', label: 'Re-hash everything', hint: 'Every product photo again. Takes longest.' },
];

const n = (value: number) => value.toLocaleString();

export default function HashMaintenance() {
  const { notify } = useShop();
  const [stats, setStats] = useState<ImageHashStats | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<HashReprocessScope | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [actionError, setActionError] = useState('');

  const load = useCallback(
    (signal?: AbortSignal) =>
      moderationApi
        .hashStats(signal)
        .then((res) => {
          setStats(res.stats);
          setError('');
        })
        .catch((err) => {
          if (!signal?.aborted) setError(readApiError(err).message);
        }),
    [],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // While photos are being hashed, the numbers are refreshed every few seconds.
  const working = stats ? stats.maintenance.status === 'running' || stats.pending > 0 : false;
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void load(), 4000);
    return () => clearInterval(t);
  }, [working, load]);

  const reprocess = async (scope: HashReprocessScope) => {
    if (scope === 'all' && !confirmAll) {
      setConfirmAll(true);
      return;
    }
    setConfirmAll(false);
    setBusy(scope);
    setActionError('');
    try {
      const res = await moderationApi.reprocessHashes(scope);
      notify(res.message, { title: 'Photo index' });
      await load();
    } catch (err) {
      setActionError(readApiError(err).message);
    } finally {
      setBusy(null);
    }
  };

  if (error && !stats)
    return (
      <div className="hlp-admin-error" role="alert">
        <AlertCircle size={18} aria-hidden="true" />
        <span>{error}</span>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  if (!stats) return <div className="sa-skeleton sa-skeleton--table" aria-hidden="true" />;

  const done = stats.hashed + stats.failed;
  const progress = stats.totalImages ? Math.round((stats.hashed / stats.totalImages) * 100) : 100;
  const cards: { label: string; value: number; tone?: string; sub?: string }[] = [
    { label: 'Product photos', value: stats.totalImages },
    { label: 'Hashed', value: stats.hashed, tone: 'good', sub: `${progress}% of all photos` },
    { label: 'Waiting', value: stats.pending + stats.missing, sub: `${n(stats.missing)} not queued yet` },
    { label: 'Failed', value: stats.failed, tone: stats.failed ? 'bad' : undefined },
    { label: 'Older version', value: stats.outdated, tone: stats.outdated ? 'warn' : undefined, sub: `Current version ${stats.version}` },
    { label: 'Too plain to compare', value: stats.lowDetail, sub: 'Exact copies only' },
    { label: 'Whitelisted photos', value: stats.whitelisted },
    { label: 'Matches to review', value: stats.openMatches, tone: stats.openMatches ? 'warn' : undefined },
  ];

  return (
    <section className="photo-index" aria-labelledby="photo-index-title">
      <div className="mod-section-head">
        <h3 id="photo-index-title">Photo index</h3>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()}>
          <RefreshCw size={14} aria-hidden="true" /> Refresh
        </button>
      </div>

      {!stats.enabled && (
        <p className="mod-note">
          <AlertCircle size={16} aria-hidden="true" />
          Copied-photo detection is turned off (IMAGE_HASHING_ENABLED=false). Photos are not hashed or compared.
        </p>
      )}

      <div className="photo-stats">
        {cards.map((c) => (
          <div key={c.label} className={`photo-stat ${c.tone ? `is-${c.tone}` : ''}`}>
            <span>{c.label}</span>
            <strong>{n(c.value)}</strong>
            {c.sub && <small>{c.sub}</small>}
          </div>
        ))}
      </div>

      <div className="mod-card">
        <div className="photo-progress__head">
          <h4>Progress</h4>
          <span className="mod-muted">
            {n(done)} of {n(stats.totalImages)} processed
            {working && (
              <>
                {' '}
                · <Loader2 size={13} className="spin" aria-hidden="true" /> working
              </>
            )}
          </span>
        </div>
        <div className="photo-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label="Photos hashed">
          <span style={{ width: `${progress}%` }} />
        </div>
        <p className="mod-muted photo-help">
          {stats.maintenance.status === 'running'
            ? `Re-hashing (${stats.maintenance.scope ?? 'photos'}) since ${when(stats.maintenance.startedAt)}: ${n(stats.maintenance.queued)} queued.`
            : stats.maintenance.finishedAt
              ? `Last run finished ${when(stats.maintenance.finishedAt)}.`
              : 'New photos are hashed automatically when a listing is saved.'}
        </p>
      </div>

      <div className="mod-card">
        <h4>Reprocess</h4>
        <div className="photo-scopes">
          {SCOPES.map((s) => (
            <div key={s.scope} className="photo-scope">
              <button
                type="button"
                className={`btn btn--sm ${s.scope === 'all' ? (confirmAll ? 'btn--danger' : 'btn--ghost') : 'btn--ghost'}`}
                onClick={() => void reprocess(s.scope)}
                disabled={Boolean(busy) || !stats.enabled || stats.maintenance.status === 'running'}
              >
                {busy === s.scope && <Loader2 size={14} className="spin" aria-hidden="true" />}
                {s.scope === 'all' && confirmAll ? 'Click again to confirm' : s.label}
              </button>
              <small className="mod-muted">{s.hint}</small>
            </div>
          ))}
        </div>
        {actionError && (
          <p className="mod-error" role="alert">
            {actionError}
          </p>
        )}
        {stats.maintenance.status === 'running' && <p className="mod-muted photo-help">A run is in progress; start another when it finishes.</p>}
      </div>

      <div className="mod-card">
        <h4>Recent failures</h4>
        {stats.recentFailures.length === 0 ? (
          <p className="mod-muted">None.</p>
        ) : (
          <div className="aia-scroll">
            <table className="aia-table mod-table">
              <thead>
                <tr>
                  <th scope="col">Photo</th>
                  <th scope="col">Problem</th>
                  <th scope="col">When</th>
                </tr>
              </thead>
              <tbody>
                {stats.recentFailures.map((f, i) => (
                  <tr key={`${f.imageUrl}-${i}`}>
                    <td className="photo-url" title={f.imageUrl}>
                      {f.imageUrl}
                    </td>
                    <td>{f.error}</td>
                    <td className="mod-nowrap">{when(f.at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
