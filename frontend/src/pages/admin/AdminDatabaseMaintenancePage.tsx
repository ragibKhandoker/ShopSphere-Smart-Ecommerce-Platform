import { AlertCircle, AlertTriangle, CalendarClock, DatabaseBackup, HardDrive, Loader2, RefreshCw, Sparkles, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { databaseMaintenanceApi } from '../../api/databaseMaintenanceApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import BackupTab from '../../components/admin/database/BackupTab.tsx';
import CleanupTab from '../../components/admin/database/CleanupTab.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import type { MaintenanceOverview } from '../../types/databaseMaintenance.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatSize, RUN_KIND_LABELS, RUN_STATUS_LABELS } from '../../utils/databaseMaintenance.ts';
import { relativeTime } from '../../utils/notifications.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

type Tab = 'cleanup' | 'backup';
const TABS: { id: Tab; label: string; icon: typeof Sparkles }[] = [
  { id: 'cleanup', label: 'Data clean-up', icon: Sparkles },
  { id: 'backup', label: 'Database backup', icon: DatabaseBackup },
];

// /admin/database: cleaning up stale data and backing up / restoring the database. Admins only (the server checks
// every call). The open tab is in the URL, so a link opens the same tab.
export default function AdminDatabaseMaintenancePage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'backup' ? 'backup' : 'cleanup';
  const [overview, setOverview] = useState<MaintenanceOverview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const request = useRef(0);

  const loadOverview = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    try {
      const res = await databaseMaintenanceApi.overview();
      if (mine !== request.current) return;
      setOverview(res.overview);
      setError('');
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  // While a job runs (here or from a schedule), the cards follow it.
  const busy = Boolean(overview?.busy);
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(loadOverview, 5000);
    return () => window.clearInterval(timer);
  }, [busy, loadOverview]);

  const selectTab = (next: Tab) =>
    setParams(
      (old) => {
        const p = new URLSearchParams(old);
        if (next === 'cleanup') p.delete('tab');
        else p.set('tab', next);
        return p;
      },
      { replace: true },
    );

  const o = overview;
  const refresh = (
    <button type="button" className="btn btn--ghost btn--sm" onClick={loadOverview} disabled={loading}>
      <RefreshCw size={15} className={loading ? 'spin' : undefined} aria-hidden="true" /> Refresh
    </button>
  );

  return (
    <AccountPanel
      title="Database maintenance"
      description="Remove stale data safely, and keep verified backups you can restore from. Every action is recorded in the audit log."
      action={refresh}
      className="dbm-page"
    >
      {error && !o && (
        <p className="dbm-note dbm-note--error" role="alert">
          <AlertCircle size={15} aria-hidden="true" /> {error}
        </p>
      )}

      {o?.maintenanceMode && (
        <div className="dbm-banner dbm-banner--running" role="status">
          <TriangleAlert size={18} aria-hidden="true" />
          <div>
            <strong>Maintenance mode is on</strong>
            <span>A restore is in progress. Shoppers can browse but can’t place orders or change anything until it finishes.</span>
          </div>
        </div>
      )}
      {o?.busy && !o.maintenanceMode && (
        <p className="dbm-note" role="status">
          <Loader2 size={15} className="spin" aria-hidden="true" /> Running now: {o.busy.name} ({RUN_KIND_LABELS[o.busy.kind].toLowerCase()}), started {relativeTime(o.busy.startedAt).toLowerCase()}.
        </p>
      )}
      {o && <ConfigWarnings config={o.config} />}

      <div className="dash-stats dbm-stats">
        <StatisticsCard
          title="Last good backup"
          value={o?.lastSuccessfulBackup ? relativeTime(o.lastSuccessfulBackup.at) : 'None'}
          icon={DatabaseBackup}
          tone={o?.lastSuccessfulBackup ? 'success' : 'warning'}
          hint={o?.lastSuccessfulBackup ? `${o.lastSuccessfulBackup.verified ? 'Verified' : 'Not verified'} · ${formatDateTime(o.lastSuccessfulBackup.at)}` : 'Create one in the backup tab'}
          loading={!o}
        />
        <StatisticsCard
          title="Backups kept"
          value={o?.availableBackups ?? 0}
          icon={HardDrive}
          tone="primary"
          hint={`${formatSize(o?.storageUsedBytes ?? 0)} used${o?.config.freeDiskBytes != null ? ` · ${formatSize(o.config.freeDiskBytes)} free on disk` : ''}`}
          loading={!o}
        />
        <StatisticsCard
          title="Next scheduled backup"
          value={o?.nextScheduledBackup ? relativeTime(o.nextScheduledBackup) : 'Not scheduled'}
          icon={CalendarClock}
          tone="info"
          hint={o?.nextScheduledBackup ? `${formatDateTime(o.nextScheduledBackup)} · ${o.pendingScheduledBackups} schedule${o.pendingScheduledBackups === 1 ? '' : 's'} on` : 'Add a schedule in the backup tab'}
          loading={!o}
        />
        <StatisticsCard
          title="Last clean-up"
          value={o?.lastCleanup ? relativeTime(o.lastCleanup.at) : 'Never'}
          icon={Sparkles}
          tone="accent"
          hint={o?.lastCleanup ? `${o.lastCleanup.name} · ${RUN_STATUS_LABELS[o.lastCleanup.status].toLowerCase()}` : 'Preview a task to start'}
          loading={!o}
        />
        <StatisticsCard
          title="Failed jobs"
          value={o?.failedJobs ?? 0}
          icon={AlertTriangle}
          tone={o?.failedJobs ? 'danger' : 'success'}
          hint="Last 30 days"
          loading={!o}
        />
      </div>

      <div className="dbm-tabs" role="tablist" aria-label="Maintenance sections">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`dbm-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`dbm-panel-${id}`}
            className={tab === id ? 'is-active' : ''}
            onClick={() => selectTab(id)}
          >
            <Icon size={16} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`dbm-panel-${tab}`} aria-labelledby={`dbm-tab-${tab}`}>
        {tab === 'cleanup' ? <CleanupTab busy={busy} onChanged={loadOverview} /> : <BackupTab overview={o} onChanged={loadOverview} />}
      </div>
    </AccountPanel>
  );
}

function ConfigWarnings({ config }: { config: MaintenanceOverview['config'] }) {
  const warnings: string[] = [];
  if (!config.encryption) warnings.push('Backups are not encrypted: set BACKUP_ENCRYPTION_KEY on the server.');
  if (config.destinations.length === 0) warnings.push('No backup storage is available, so backups can’t be created.');
  if (!config.restoreEnabled) warnings.push('Restores are switched off on this server (DATABASE_RESTORE_ENABLED).');
  if (config.freeDiskBytes !== null && config.freeDiskBytes < 500 * 1024 * 1024 && config.destinations.includes('local')) {
    warnings.push(`Only ${formatSize(config.freeDiskBytes)} free on the server disk.`);
  }
  return (
    <div className="dbm-env">
      <span className={`dbm-chip ${config.production ? 'dbm-chip--danger' : ''}`}>{config.production ? 'Production' : config.environment}</span>
      {warnings.map((w) => (
        <span key={w} className="dbm-env__warn">
          <AlertTriangle size={14} aria-hidden="true" /> {w}
        </span>
      ))}
    </div>
  );
}
