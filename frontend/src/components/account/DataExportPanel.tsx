import { AlertCircle, CheckCircle2, Clock, Download, FileArchive, FileJson, FileSpreadsheet, History, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { accountDataApi, saveFile } from '../../api/accountDataApi.ts';
import { ApiError } from '../../api/client.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { DataExport, DataExportFormat, DataExportLimits } from '../../types/accountData.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { EXPORT_CATEGORIES, EXPORT_FORMATS, EXPORT_STATUS_LABELS, exportFailure, FORMAT_LABELS, formatBytes } from '../../utils/accountData.ts';
import { relativeTime } from '../../utils/notifications.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import AccountPanel, { EmptyState } from './AccountPanel.tsx';

const ICONS = { json: FileJson, csv: FileSpreadsheet, zip: FileArchive } as const;
/** While a file is being made: how often the page asks whether it is ready. */
const POLL_MS = 3000;

const working = (e: DataExport | null) => e?.status === 'pending' || e?.status === 'processing';

// Settings → Privacy & data: a copy of everything the account has, made in the background and downloaded
// with the session (the file has no public address). Status, the last export and the history.
export default function DataExportPanel() {
  const { notify } = useShop();
  const [latest, setLatest] = useState<DataExport | null>(null);
  const [limits, setLimits] = useState<DataExportLimits | null>(null);
  const [history, setHistory] = useState<DataExport[] | null>(null);
  const [error, setError] = useState('');
  const [format, setFormat] = useState<DataExportFormat>('zip');
  const [confirming, setConfirming] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  const busy = useRef(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const [status, list] = await Promise.all([accountDataApi.exportStatus(), accountDataApi.exportHistory()]);
      setLatest(status.export);
      setLimits(status.limits);
      setHistory(list.exports);
    } catch (err) {
      setError(readApiError(err).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // The file is made in the background: ask again until it is ready or has failed.
  const latestStatus = latest?.status;
  useEffect(() => {
    if (latestStatus !== 'pending' && latestStatus !== 'processing') return;
    const timer = window.setInterval(async () => {
      try {
        const status = await accountDataApi.exportStatus();
        const fresh = status.export;
        setLatest(fresh);
        setLimits(status.limits);
        // The same row in the history changes with it, before the history is read again.
        if (fresh) setHistory((h) => h?.map((e) => (e.id === fresh.id ? fresh : e)) ?? h);
        if (!working(fresh)) {
          setHistory((await accountDataApi.exportHistory()).exports);
          if (fresh?.status === 'completed') notify('Your data file is ready to download.', { title: 'Download ready', variant: 'success' });
        }
      } catch {
        // Tried again at the next tick.
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [latestStatus, notify]);

  const start = async () => {
    if (busy.current) return;
    busy.current = true;
    setRequesting(true);
    try {
      const res = await accountDataApi.requestExport(format);
      setConfirming(false);
      setLatest(res.export);
      setHistory((h) => [res.export, ...(h ?? [])]);
      setLimits((l) => (l ? { ...l, usedToday: l.usedToday + 1 } : l));
      notify(res.message, { title: 'Preparing your data', variant: 'info' });
    } catch (err) {
      setConfirming(false);
      const code = err instanceof ApiError ? err.code : undefined;
      notify(readApiError(err).message, { title: code === 'EXPORT_LIMIT' ? 'Daily limit reached' : 'Couldn’t start the download', variant: 'error' });
      if (code === 'EXPORT_IN_PROGRESS') load();
    } finally {
      busy.current = false;
      setRequesting(false);
    }
  };

  const download = async (item: DataExport) => {
    if (downloading) return;
    setDownloading(item.id);
    try {
      const { blob, fileName } = await accountDataApi.downloadExport(item.id);
      saveFile(blob, fileName);
      setHistory((h) => h?.map((e) => (e.id === item.id ? { ...e, downloadCount: e.downloadCount + 1 } : e)) ?? h);
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t download the file', variant: 'error' });
      if (err instanceof ApiError && (err.status === 410 || err.status === 404)) load();
    } finally {
      setDownloading(null);
    }
  };

  const atLimit = limits ? limits.usedToday >= limits.perDay : false;
  const lastDone = history?.find((e) => e.completedAt && e.status !== 'failed');

  return (
    <AccountPanel
      id="download-data"
      title="Download your data"
      description="Get a copy of the personal data ShopSphere holds about you. We prepare it in the background and let you know when it’s ready."
      className="pd-panel"
    >
      {error && !history ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your downloads"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !history || !limits ? (
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading your data downloads">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : (
        <div className="pd-export">
          <div className="pd-export__main">
            <fieldset className="pd-formats" disabled={requesting || working(latest)}>
              <legend>Choose a format</legend>
              {EXPORT_FORMATS.map((f) => {
                const Icon = ICONS[f.value];
                return (
                  <label key={f.value} className={`pd-format ${format === f.value ? 'is-selected' : ''}`}>
                    <input type="radio" name="export-format" value={f.value} checked={format === f.value} onChange={() => setFormat(f.value)} />
                    <span className="pd-format__icon" aria-hidden="true">
                      <Icon size={20} />
                    </span>
                    <span className="pd-format__text">
                      <strong>{f.label}</strong>
                      <small>{f.description}</small>
                    </span>
                  </label>
                );
              })}
            </fieldset>

            <CurrentExport item={latest} downloading={downloading === latest?.id} onDownload={download} />

            <div className="pd-export__actions">
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => setConfirming(true)}
                disabled={requesting || working(latest) || atLimit}
              >
                {working(latest) ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
                {working(latest) ? 'Preparing your file…' : 'Request data download'}
              </button>
              <p className="pd-muted">
                {atLimit
                  ? `You’ve used all ${limits.perDay} downloads for today. Try again tomorrow.`
                  : `${limits.usedToday} of ${limits.perDay} used in the last 24 hours · files can be downloaded for ${limits.downloadHours} hours`}
              </p>
            </div>
            <p className="pd-muted pd-last">
              <History size={15} aria-hidden="true" />
              {lastDone?.completedAt ? (
                <>
                  Last export: <time dateTime={lastDone.completedAt}>{formatDateTime(lastDone.completedAt)}</time>
                </>
              ) : (
                'You haven’t downloaded your data yet.'
              )}
            </p>
          </div>

          <aside className="pd-included" aria-label="What’s included">
            <strong>What’s included</strong>
            <ul>
              {EXPORT_CATEGORIES.map((c) => (
                <li key={c}>
                  <CheckCircle2 size={15} aria-hidden="true" /> {c}
                </li>
              ))}
            </ul>
            <p className="pd-included__safe">
              <ShieldCheck size={15} aria-hidden="true" /> Never included: your password, sign-in tokens or security codes.
            </p>
          </aside>

          {history.length > 0 && <ExportHistory items={history} downloading={downloading} onDownload={download} onRefresh={load} />}
        </div>
      )}

      <ConfirmDialog
        open={confirming}
        tone="primary"
        title={`Prepare a ${FORMAT_LABELS[format]} download?`}
        message={`We’ll collect your data into a ${FORMAT_LABELS[format]} file. It usually takes a minute. We’ll notify you and email you when it’s ready, and you can download it here for ${limits?.downloadHours ?? 48} hours.`}
        confirmLabel={requesting ? 'Starting…' : 'Prepare my data'}
        busy={requesting}
        onConfirm={start}
        onCancel={() => setConfirming(false)}
      />
    </AccountPanel>
  );
}

function CurrentExport({ item, downloading, onDownload }: { item: DataExport | null; downloading: boolean; onDownload: (e: DataExport) => void }) {
  if (!item) return null;
  if (item.status === 'pending' || item.status === 'processing') {
    return (
      <div className="pd-current pd-current--working" role="status">
        <Loader2 size={20} className="spin" aria-hidden="true" />
        <div>
          <strong>Preparing your {FORMAT_LABELS[item.format]} file</strong>
          <p>Requested {relativeTime(item.requestedAt)}. You can leave this page: we’ll notify you when it’s ready.</p>
          <span className="pd-progress" aria-hidden="true">
            <span />
          </span>
        </div>
      </div>
    );
  }
  if (item.status === 'completed') {
    return (
      <div className="pd-current pd-current--ready" role="status">
        <CheckCircle2 size={20} aria-hidden="true" />
        <div>
          <strong>Your {FORMAT_LABELS[item.format]} file is ready</strong>
          <p>
            {formatBytes(item.size)}
            {item.expiresAt && (
              <>
                {' · '}available until <time dateTime={item.expiresAt}>{formatDateTime(item.expiresAt)}</time>
              </>
            )}
          </p>
        </div>
        <button type="button" className="btn btn--primary btn--sm" onClick={() => onDownload(item)} disabled={downloading}>
          {downloading ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />} Download
        </button>
      </div>
    );
  }
  if (item.status === 'failed') {
    return (
      <div className="pd-current pd-current--failed" role="alert">
        <AlertCircle size={20} aria-hidden="true" />
        <div>
          <strong>We couldn’t prepare your file</strong>
          <p>{exportFailure(item.errorCode)}</p>
        </div>
      </div>
    );
  }
  return null;
}

function ExportHistory({
  items,
  downloading,
  onDownload,
  onRefresh,
}: {
  items: DataExport[];
  downloading: string | null;
  onDownload: (e: DataExport) => void;
  onRefresh: () => void;
}) {
  return (
    <section className="pd-history" aria-labelledby="pd-history-title">
      <header>
        <h3 id="pd-history-title">Download history</h3>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onRefresh}>
          <RefreshCw size={14} aria-hidden="true" /> Refresh
        </button>
      </header>
      <div className="admin-table-wrap">
        <table className="admin-table pd-table">
          <thead>
            <tr>
              <th>Requested</th>
              <th>Format</th>
              <th>Status</th>
              <th>Size</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {items.map((e) => (
              <tr key={e.id}>
                <td data-label="Requested">
                  <time dateTime={e.requestedAt}>{formatDateTime(e.requestedAt)}</time>
                </td>
                <td data-label="Format">{FORMAT_LABELS[e.format]}</td>
                <td data-label="Status">
                  <span className={`pd-badge pd-badge--${e.status}`}>{EXPORT_STATUS_LABELS[e.status]}</span>
                  {e.status === 'completed' && e.expiresAt && (
                    <small className="pd-table__note">
                      <Clock size={12} aria-hidden="true" /> until {formatDateTime(e.expiresAt)}
                    </small>
                  )}
                  {e.downloadCount > 0 && (
                    <small className="pd-table__note">
                      Downloaded {e.downloadCount}×
                    </small>
                  )}
                </td>
                <td data-label="Size">{formatBytes(e.size)}</td>
                <td className="admin-table__actions">
                  {e.status === 'completed' && (
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => onDownload(e)} disabled={Boolean(downloading)}>
                      {downloading === e.id ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />} Download
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
