import {
  AlertCircle,
  ArchiveRestore,
  CheckCircle2,
  ChevronDown,
  Download,
  HardDrive,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Unlock,
} from 'lucide-react';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { saveFile } from '../../../api/accountDataApi.ts';
import { databaseMaintenanceApi } from '../../../api/databaseMaintenanceApi.ts';
import { toast } from '../../../utils/toast.ts';
import { useShop } from '../../../context/ShopContext.tsx';
import type { Backup, BackupListQuery, BackupStatus, MaintenanceOverview, MaintenanceRun, RetentionReport } from '../../../types/databaseMaintenance.ts';
import { readApiError } from '../../../utils/accountValidation.ts';
import {
  BACKUP_STATUS_FILTERS,
  BACKUP_STATUS_LABELS,
  BACKUP_TRIGGER_LABELS,
  formatCount,
  formatSize,
  progressText,
  useRunWatcher,
} from '../../../utils/databaseMaintenance.ts';
import { relativeTime } from '../../../utils/notifications.ts';
import { formatDateTime } from '../../../utils/orderStatus.ts';
import { EmptyState } from '../../account/AccountPanel.tsx';
import ConfirmDialog from '../../common/ConfirmDialog.tsx';
import Pager from '../../common/Pager.tsx';
import BackupDetail from './BackupDetail.tsx';
import CreateBackupDialog from './CreateBackupDialog.tsx';
import Modal from './Modal.tsx';
import RestoreDialog from './RestoreDialog.tsx';
import RestoreHistory from './RestoreHistory.tsx';
import Schedules from './Schedules.tsx';

const PER_PAGE = 10;
const ACTIVE: BackupStatus[] = ['pending', 'running', 'restoring'];
const SORTS = {
  newest: { sort: 'createdAt', sortOrder: 'desc' },
  oldest: { sort: 'createdAt', sortOrder: 'asc' },
  largest: { sort: 'sizeBytes', sortOrder: 'desc' },
  name: { sort: 'name', sortOrder: 'asc' },
} as const;
type SortKey = keyof typeof SORTS;

interface Props {
  overview: MaintenanceOverview | null;
  onChanged: () => void;
}

type Filters = Required<Pick<BackupListQuery, 'status' | 'type' | 'trigger'>> & { from: string; to: string; sortKey: SortKey };
const NO_FILTERS: Filters = { status: 'all', type: 'all', trigger: 'all', from: '', to: '', sortKey: 'newest' };

// The "Database backup" tab: the list of backups (filter, sort, page), creating, verifying, downloading, protecting,
// restoring and deleting them; the schedules; retention; and the history of restores.
export default function BackupTab({ overview, onChanged }: Props) {
  const { notify } = useShop();
  const watch = useRunWatcher();
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ backups: Backup[]; total: number; pages: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [restoring, setRestoring] = useState<Backup | null>(null);
  const [deleting, setDeleting] = useState<Backup | null>(null);
  const [acting, setActing] = useState<string | null>(null);
  const [retention, setRetention] = useState<RetentionReport | 'loading' | null>(null);
  const [applyingRetention, setApplyingRetention] = useState(false);
  const [restoreRun, setRestoreRun] = useState<MaintenanceRun | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const request = useRef(0);
  const config = overview?.config ?? null;
  const busy = Boolean(overview?.busy);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    try {
      const { sortKey, ...rest } = filters;
      const res = await databaseMaintenanceApi.backups({ ...rest, ...SORTS[sortKey], page, limit: PER_PAGE });
      if (mine !== request.current) return;
      setData({ backups: res.backups, total: res.total, pages: res.pages });
      setError('');
      if (page > 1 && page > res.pages) setPage(Math.max(1, res.pages));
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [filters, page]);

  useEffect(() => {
    load();
  }, [load]);

  // While a backup is being written or restored, the list keeps itself up to date.
  const anyActive = Boolean(data?.backups.some((b) => ACTIVE.includes(b.status)));
  useEffect(() => {
    if (!anyActive) return;
    const timer = window.setInterval(() => {
      load();
      onChanged();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [anyActive, load, onChanged]);

  const change = (next: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...next }));
    setPage(1);
  };
  const filtered = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);

  // One action at a time, however fast the clicks come.
  const once = async (key: string, work: () => Promise<void>) => {
    if (acting) return;
    setActing(key);
    try {
      await work();
    } finally {
      setActing(null);
    }
  };

  const verify = (b: Backup) =>
    once(`verify:${b.id}`, async () => {
      try {
        const { run } = await databaseMaintenanceApi.verifyBackup(b.id);
        // The same toast says how it went.
        const id = toast.loading('Reading the backup back in full…', { title: 'Verifying' });
        watch(run.id, (latest) => {
          if (latest.status === 'running') return;
          load();
          onChanged();
          toast.show(latest.status === 'completed' ? 'success' : 'error', latest.summary, { id, title: latest.status === 'completed' ? 'Backup verified' : 'Verification failed' });
        });
      } catch (err) {
        notify(readApiError(err).message, { title: 'Couldn’t verify', variant: 'error' });
      }
    });

  const download = (b: Backup) =>
    once(`download:${b.id}`, async () => {
      try {
        const { blob, fileName } = await databaseMaintenanceApi.downloadBackup(b.id);
        saveFile(blob, fileName);
        notify(b.encrypted ? 'The file is encrypted: it can only be read with this server’s backup key.' : 'Keep the file somewhere safe: it contains customer data.', {
          title: 'Backup downloaded',
          variant: 'success',
        });
      } catch (err) {
        notify(readApiError(err).message, { title: 'Couldn’t download', variant: 'error' });
      }
    });

  const toggleProtect = (b: Backup) =>
    once(`protect:${b.id}`, async () => {
      try {
        await databaseMaintenanceApi.updateBackup(b.id, { protected: !b.protected });
        notify(b.protected ? 'Retention may remove it when it gets old.' : 'Retention will never remove it, and it can’t be deleted until unprotected.', {
          title: b.protected ? 'Protection removed' : 'Backup protected',
          variant: 'success',
        });
        load();
      } catch (err) {
        notify(readApiError(err).message, { title: 'Couldn’t change it', variant: 'error' });
      }
    });

  const remove = () => {
    const target = deleting;
    if (!target) return;
    once(`delete:${target.id}`, async () => {
      try {
        await databaseMaintenanceApi.deleteBackup(target.id);
        notify(`${target.name} was deleted.`, { title: 'Backup deleted', variant: 'success' });
        load();
        onChanged();
      } catch (err) {
        notify(readApiError(err).message, { title: 'Couldn’t delete', variant: 'error' });
      } finally {
        setDeleting(null);
      }
    });
  };

  const showRetention = async () => {
    setRetention('loading');
    try {
      setRetention((await databaseMaintenanceApi.retentionPreview()).retention);
    } catch (err) {
      setRetention(null);
      notify(readApiError(err).message, { title: 'Couldn’t check retention', variant: 'error' });
    }
  };

  const applyRetention = async () => {
    setApplyingRetention(true);
    try {
      const { run } = await databaseMaintenanceApi.applyRetention();
      setRetention(null);
      onChanged();
      watch(run.id, (latest) => {
        if (latest.status === 'running') return;
        load();
        onChanged();
        notify(latest.summary, { title: latest.status === 'completed' ? 'Retention applied' : 'Retention failed', variant: latest.status === 'completed' ? 'success' : 'error' });
      });
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t apply retention', variant: 'error' });
    } finally {
      setApplyingRetention(false);
    }
  };

  const followRestore = (run: MaintenanceRun) => {
    setRestoring(null);
    setRestoreRun(run);
    onChanged();
    watch(
      run.id,
      (latest) => {
        setRestoreRun(latest);
        if (latest.status === 'running') return;
        load();
        onChanged();
        setHistoryKey((k) => k + 1);
      },
      (message) => setRestoreRun((r) => (r ? { ...r, status: 'failed', errorSummary: message } : r)),
    );
  };

  const create = (
    <button type="button" className="btn btn--primary btn--sm" onClick={() => setCreating(true)} disabled={!config || busy}>
      <Plus size={15} aria-hidden="true" /> Create backup
    </button>
  );

  return (
    <div className="dbm-tab">
      {restoreRun && (
        <div className={`dbm-banner dbm-banner--${restoreRun.status}`} role="status" aria-live="polite">
          {restoreRun.status === 'running' ? (
            <Loader2 size={18} className="spin" aria-hidden="true" />
          ) : restoreRun.status === 'completed' ? (
            <CheckCircle2 size={18} aria-hidden="true" />
          ) : (
            <AlertCircle size={18} aria-hidden="true" />
          )}
          <div>
            <strong>
              {restoreRun.status === 'running' ? 'Restoring… the site is in maintenance mode' : restoreRun.status === 'completed' ? 'Restore finished' : 'Restore failed'}
            </strong>
            <span>{restoreRun.status === 'running' ? progressText(restoreRun.progress) || 'Starting…' : restoreRun.errorSummary || restoreRun.summary}</span>
          </div>
          {restoreRun.status !== 'running' && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setRestoreRun(null)}>
              Dismiss
            </button>
          )}
        </div>
      )}

      <div className="dbm-toolbar">
        <div className="admin-filters" role="tablist" aria-label="Filter by status">
          {BACKUP_STATUS_FILTERS.map((s) => (
            <button key={s} type="button" role="tab" aria-selected={filters.status === s} className={filters.status === s ? 'is-active' : ''} onClick={() => change({ status: s })}>
              {s === 'all' ? 'All' : BACKUP_STATUS_LABELS[s]}
            </button>
          ))}
        </div>
        <div className="dbm-toolbar__actions">
          <button type="button" className="btn btn--ghost btn--sm" onClick={showRetention} disabled={retention === 'loading'}>
            {retention === 'loading' ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <ArchiveRestore size={15} aria-hidden="true" />} Retention
          </button>
          {create}
        </div>
      </div>
      <div className="dbm-filters">
        <label>
          <span>Type</span>
          <select value={filters.type} onChange={(e) => change({ type: e.target.value as Filters['type'] })}>
            <option value="all">All types</option>
            <option value="full">Full</option>
            <option value="selective">Chosen collections</option>
          </select>
        </label>
        <label>
          <span>Started by</span>
          <select value={filters.trigger} onChange={(e) => change({ trigger: e.target.value as Filters['trigger'] })}>
            <option value="all">Anyone</option>
            {Object.entries(BACKUP_TRIGGER_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>From</span>
          <input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => change({ from: e.target.value })} />
        </label>
        <label>
          <span>To</span>
          <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => change({ to: e.target.value })} />
        </label>
        <label>
          <span>Sort</span>
          <select value={filters.sortKey} onChange={(e) => change({ sortKey: e.target.value as SortKey })}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
            <option value="largest">Largest first</option>
            <option value="name">Name</option>
          </select>
        </label>
        {filtered && (
          <button type="button" className="dbm-link" onClick={() => change(NO_FILTERS)}>
            Clear filters
          </button>
        )}
      </div>

      {error && !data ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load the backups"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading backups">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.backups.length === 0 ? (
        <EmptyState
          icon={<HardDrive size={26} />}
          title={filtered ? 'No matching backups' : 'No backups yet'}
          action={
            filtered ? (
              <button type="button" className="btn btn--ghost" onClick={() => change(NO_FILTERS)}>
                Clear filters
              </button>
            ) : (
              create
            )
          }
        >
          {filtered ? 'Try another status, type or date.' : 'Create a backup now, and add a schedule below so they happen by themselves.'}
        </EmptyState>
      ) : (
        <>
          {error && (
            <p className="dbm-note dbm-note--error" role="alert">
              <AlertCircle size={15} aria-hidden="true" /> {error}
            </p>
          )}
          <p className="dbm-count" aria-live="polite">
            {data.total} {data.total === 1 ? 'backup' : 'backups'}
          </p>
          <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            <table className="admin-table dbm-table dbm-backups">
              <thead>
                <tr>
                  <th>Backup</th>
                  <th>Contents</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {data.backups.map((b) => {
                  const expanded = open === b.id;
                  const active = ACTIVE.includes(b.status);
                  const usable = ['completed', 'restored', 'verification_failed'].includes(b.status);
                  const restorable = ['completed', 'restored'].includes(b.status) && b.verified;
                  return (
                    <Fragment key={b.id}>
                      <tr className={expanded ? 'is-open' : ''}>
                        <td data-label="Backup">
                          <div className="dbm-cell">
                            <strong>
                              {b.protected && <Lock size={13} aria-label="Protected" className="dbm-lock" />} {b.name}
                            </strong>
                            <small className="dbm-muted dbm-mono">{b.id}</small>
                            <small className="dbm-muted">{BACKUP_TRIGGER_LABELS[b.trigger]}</small>
                          </div>
                        </td>
                        <td data-label="Contents">
                          <div className="dbm-cell">
                            <span>{b.type === 'full' ? 'Full' : `${b.selected.length} collection${b.selected.length === 1 ? '' : 's'}`}</span>
                            <small className="dbm-muted">
                              {formatSize(b.sizeBytes)} · {formatCount(b.documents)} docs
                            </small>
                          </div>
                        </td>
                        <td data-label="Status">
                          <div className="dbm-cell">
                            <span className={`dbm-badge dbm-badge--${b.status}`}>{BACKUP_STATUS_LABELS[b.status]}</span>
                            {active ? (
                              <small className="dbm-running">
                                <Loader2 size={12} className="spin" aria-hidden="true" /> {progressText(b.progress) || 'Working…'}
                              </small>
                            ) : (
                              usable && (
                                <small className={b.verified ? 'dbm-ok' : 'dbm-error'}>
                                  {b.verified ? <ShieldCheck size={12} aria-hidden="true" /> : <AlertCircle size={12} aria-hidden="true" />}{' '}
                                  {b.verified ? 'Verified' : 'Not verified'}
                                </small>
                              )
                            )}
                          </div>
                        </td>
                        <td data-label="Created">
                          <div className="dbm-cell">
                            <time dateTime={b.createdAt} title={formatDateTime(b.createdAt)}>
                              {relativeTime(b.createdAt)}
                            </time>
                            <small className="dbm-muted">{b.createdBy?.name ?? (b.trigger === 'scheduled' ? 'Schedule' : '—')}</small>
                          </div>
                        </td>
                        <td className="admin-table__actions">
                          <div className="dbm-actions">
                            {restorable && (
                              <button
                                type="button"
                                className="btn btn--ghost btn--sm dbm-danger-btn"
                                onClick={() => setRestoring(b)}
                                disabled={busy || !config?.restoreEnabled}
                                title={config?.restoreEnabled ? undefined : 'Restores are switched off on this server'}
                              >
                                <RotateCcw size={14} aria-hidden="true" /> Restore
                              </button>
                            )}
                            <button type="button" className="btn btn--ghost btn--sm" aria-expanded={expanded} aria-controls={`dbm-${b.id}`} onClick={() => setOpen(expanded ? null : b.id)}>
                              Details <ChevronDown size={14} aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                      {expanded && (
                        <tr className="dbm-detail-row" id={`dbm-${b.id}`}>
                          <td colSpan={5}>
                            <BackupDetail backup={b} />
                            {!active && (
                              <div className="dbm-actions dbm-actions--detail">
                                {usable && (
                                  <>
                                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => verify(b)} disabled={Boolean(acting) || busy}>
                                      {acting === `verify:${b.id}` ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <ShieldCheck size={14} aria-hidden="true" />} Verify again
                                    </button>
                                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => download(b)} disabled={Boolean(acting)}>
                                      {acting === `download:${b.id}` ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />} Download
                                    </button>
                                  </>
                                )}
                                <button type="button" className="btn btn--ghost btn--sm" onClick={() => toggleProtect(b)} disabled={Boolean(acting)}>
                                  {b.protected ? <Unlock size={14} aria-hidden="true" /> : <Lock size={14} aria-hidden="true" />} {b.protected ? 'Unprotect' : 'Protect'}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn--ghost btn--sm dbm-danger-btn"
                                  onClick={() => setDeleting(b)}
                                  disabled={Boolean(acting) || b.protected}
                                  title={b.protected ? 'Unprotect it first' : undefined}
                                >
                                  <Trash2 size={14} aria-hidden="true" /> Delete
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager page={page} pages={data.pages} disabled={loading} onPage={setPage} />
        </>
      )}

      {config && <Schedules config={config} onChanged={onChanged} />}
      <RestoreHistory key={historyKey} />

      {creating && config && (
        <CreateBackupDialog
          config={config}
          onClose={() => setCreating(false)}
          onStarted={(id) => {
            setCreating(false);
            notify(`Backup ${id} started. It appears in the list with its progress.`, { title: 'Backup started', variant: 'success' });
            setFilters(NO_FILTERS);
            setPage(1);
            load();
            onChanged();
          }}
        />
      )}
      {restoring && config && <RestoreDialog backup={restoring} config={config} onClose={() => setRestoring(null)} onStarted={followRestore} />}
      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete this backup?"
        message={
          deleting
            ? `“${deleting.name}” (${deleting.id}, ${formatSize(deleting.sizeBytes)}) will be removed from storage for good. The newest verified backup can’t be deleted.`
            : ''
        }
        confirmLabel="Delete backup"
        busy={Boolean(acting?.startsWith('delete:'))}
        onConfirm={remove}
        onCancel={() => setDeleting(null)}
      />
      <Modal
        open={Boolean(retention && retention !== 'loading')}
        wide
        title="Backup retention"
        description="Old backups beyond each schedule’s limit and old pre-restore backups. Protected backups and the newest verified one are always kept."
        busy={applyingRetention}
        onClose={() => setRetention(null)}
        footer={
          retention && retention !== 'loading' ? (
            <>
              <button type="button" className="btn btn--ghost" onClick={() => setRetention(null)} disabled={applyingRetention}>
                Close
              </button>
              <button type="button" className="btn btn--danger" onClick={applyRetention} disabled={applyingRetention || retention.remove.length === 0 || busy}>
                {applyingRetention && <Loader2 size={15} className="spin" aria-hidden="true" />} Remove {retention.remove.length} old backup
                {retention.remove.length === 1 ? '' : 's'}
              </button>
            </>
          ) : undefined
        }
      >
        {retention && retention !== 'loading' && (
          <div className="dbm-retention">
            <p>
              <strong>{retention.remove.length}</strong> would be removed, freeing <strong>{formatSize(retention.freedBytes)}</strong>. {retention.keep.length} kept.
            </p>
            {retention.remove.length > 0 && (
              <ul className="dbm-list dbm-list--remove">
                {retention.remove.map((r) => (
                  <li key={r.id}>
                    <Trash2 size={14} aria-hidden="true" />
                    <span>
                      <strong>{r.name}</strong>{' '}
                      <small className="dbm-muted">
                        {formatDateTime(r.createdAt)} · {formatSize(r.sizeBytes)} · {r.reason}
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {retention.keep.length > 0 && (
              <details>
                <summary>Kept ({retention.keep.length})</summary>
                <ul className="dbm-list">
                  {retention.keep.map((r) => (
                    <li key={r.id}>
                      <ShieldCheck size={14} aria-hidden="true" />
                      <span>
                        <strong>{r.name}</strong>{' '}
                        <small className="dbm-muted">
                          {formatDateTime(r.createdAt)} · {r.reason}
                        </small>
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
