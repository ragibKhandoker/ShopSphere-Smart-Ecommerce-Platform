// Labels and helpers for the database maintenance page (/admin/database).
import { useCallback, useEffect, useRef } from 'react';
import { databaseMaintenanceApi } from '../api/databaseMaintenanceApi.ts';
import type { BackupStatus, BackupTrigger, CleanupTask, MaintenanceRun, MaintenanceRunKind, MaintenanceRunStatus } from '../types/databaseMaintenance.ts';

export const BACKUP_STATUS_LABELS: Record<BackupStatus, string> = {
  pending: 'Waiting',
  running: 'In progress',
  completed: 'Completed',
  verification_failed: 'Verification failed',
  failed: 'Failed',
  restoring: 'Restoring',
  restored: 'Restored',
  deleted: 'Deleted',
};

export const BACKUP_STATUS_FILTERS: (BackupStatus | 'all')[] = ['all', 'completed', 'restored', 'running', 'verification_failed', 'failed'];

export const BACKUP_TRIGGER_LABELS: Record<BackupTrigger, string> = {
  manual: 'By hand',
  scheduled: 'Scheduled',
  pre_restore: 'Before a restore',
  cli: 'Command line',
  imported: 'Imported',
};

export const RUN_STATUS_LABELS: Record<MaintenanceRunStatus, string> = {
  running: 'Running',
  completed: 'Completed',
  partial: 'Partly done',
  failed: 'Failed',
};

export const RUN_KIND_LABELS: Record<MaintenanceRunKind, string> = {
  cleanup_preview: 'Clean-up preview',
  cleanup: 'Clean-up',
  backup: 'Backup',
  verify: 'Verification',
  restore: 'Restore',
  retention_preview: 'Retention',
  retention: 'Retention',
  download: 'Download',
  delete: 'Delete',
  settings: 'Settings',
  schedule: 'Schedule',
};

export const CATEGORY_LABELS: Record<CleanupTask['category'], string> = {
  authentication: 'Sign-in',
  notifications: 'Notifications',
  orphaned: 'Orphaned records',
  files: 'Files',
  promotions: 'Promotions',
};

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** 1.2 GB, 340 MB, 12 KB; a dash when unknown. */
export const formatSize = (bytes: number | null | undefined) => {
  if (bytes === null || bytes === undefined) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
};

export const formatDuration = (ms: number | null) => {
  if (ms === null) return '—';
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`;
};

export const formatCount = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString('en-US'));

export const progressText = (p: { done: number; total: number; step: string } | null) =>
  p ? `${p.step}${p.total ? ` · ${Math.min(100, Math.round((p.done / p.total) * 100))}%` : ''}` : '';

/**
 * Follows background runs until they finish: `watch(runId, onUpdate)` asks every two seconds and calls onUpdate with
 * each answer (the last one has a status other than running). Stops when the page closes.
 */
export function useRunWatcher() {
  const timers = useRef(new Map<string, number>());
  useEffect(() => {
    const all = timers.current;
    return () => {
      for (const t of all.values()) window.clearTimeout(t);
      all.clear();
    };
  }, []);

  return useCallback((runId: string, onUpdate: (run: MaintenanceRun) => void, onError?: (message: string) => void) => {
    let failures = 0;
    const tick = async () => {
      try {
        const { run } = await databaseMaintenanceApi.run(runId);
        failures = 0;
        onUpdate(run);
        if (run.status !== 'running') {
          timers.current.delete(runId);
          return;
        }
      } catch (err) {
        // A restore swaps collections, and the server may be briefly busy: a few misses are fine.
        failures += 1;
        if (failures >= 8) {
          timers.current.delete(runId);
          onError?.((err as Error).message || 'Lost track of the job. Refresh the page to see how it went.');
          return;
        }
      }
      // Gone from the map: the page closed.
      if (timers.current.has(runId)) timers.current.set(runId, window.setTimeout(tick, 2000));
    };
    window.clearTimeout(timers.current.get(runId));
    timers.current.set(runId, window.setTimeout(tick, 800));
  }, []);
}
