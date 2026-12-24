import { AlertCircle, Eye, History, Loader2, Play, Settings2, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { databaseMaintenanceApi } from '../../../api/databaseMaintenanceApi.ts';
import { useShop } from '../../../context/ShopContext.tsx';
import type { CleanupTask, CleanupTaskSettings, MaintenanceRun } from '../../../types/databaseMaintenance.ts';
import { readApiError } from '../../../utils/accountValidation.ts';
import { CATEGORY_LABELS, formatCount, formatDuration, progressText, RUN_STATUS_LABELS, useRunWatcher } from '../../../utils/databaseMaintenance.ts';
import { relativeTime } from '../../../utils/notifications.ts';
import { formatDateTime } from '../../../utils/orderStatus.ts';
import { EmptyState } from '../../account/AccountPanel.tsx';
import ConfirmDialog from '../../common/ConfirmDialog.tsx';
import Pager from '../../common/Pager.tsx';
import CleanupReportView from './CleanupReportView.tsx';
import Modal from './Modal.tsx';

/** A preview counts for this long (the server checks it too). */
const PREVIEW_VALID_MS = 30 * 60_000;

interface Props {
  /** Another heavy job is running (from the overview). */
  busy: boolean;
  onChanged: () => void;
}

// The "Data clean-up" tab: each task can be previewed (nothing is deleted), then run from that preview after a
// confirmation. Tasks that only report never delete.
export default function CleanupTab({ busy, onChanged }: Props) {
  const { notify } = useShop();
  const watch = useRunWatcher();
  const [tasks, setTasks] = useState<CleanupTask[] | null>(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState<Record<string, MaintenanceRun | 'starting'>>({});
  const [preview, setPreview] = useState<{ task: CleanupTask; run: MaintenanceRun } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [historyFor, setHistoryFor] = useState<CleanupTask | null>(null);
  const [configuring, setConfiguring] = useState<CleanupTask | null>(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const { tasks: list } = await databaseMaintenanceApi.cleanupTasks();
      setTasks(list);
    } catch (err) {
      setError(readApiError(err).message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const follow = (task: CleanupTask, run: MaintenanceRun, onDone: (run: MaintenanceRun) => void) => {
    setWorking((w) => ({ ...w, [task.id]: run }));
    watch(
      run.id,
      (latest) => {
        setWorking((w) => ({ ...w, [task.id]: latest }));
        if (latest.status === 'running') return;
        setWorking(({ [task.id]: _done, ...rest }) => rest);
        onDone(latest);
      },
      (message) => {
        setWorking(({ [task.id]: _done, ...rest }) => rest);
        notify(message, { title: 'Clean-up', variant: 'info' });
      },
    );
  };

  const startPreview = async (task: CleanupTask) => {
    setWorking((w) => ({ ...w, [task.id]: 'starting' }));
    try {
      const { run } = await databaseMaintenanceApi.previewCleanup(task.id);
      follow(task, run, (done) => {
        load();
        if (done.status === 'failed') notify(done.errorSummary || 'The preview failed.', { title: 'Preview failed', variant: 'error' });
        else setPreview({ task, run: done });
      });
    } catch (err) {
      setWorking(({ [task.id]: _x, ...rest }) => rest);
      notify(readApiError(err).message, { title: 'Couldn’t start the preview', variant: 'error' });
    }
  };

  // "Run clean-up" goes through a recent preview: the one already made, or a new one.
  const startRun = async (task: CleanupTask) => {
    const recent = task.lastPreview && Date.now() - new Date(task.lastPreview.at).getTime() < PREVIEW_VALID_MS - 60_000;
    if (!recent) return startPreview(task);
    try {
      const { run } = await databaseMaintenanceApi.run(task.lastPreview!.runId);
      if (run.status === 'completed' && run.report) setPreview({ task, run });
      else startPreview(task);
    } catch {
      startPreview(task);
    }
  };

  const execute = async () => {
    if (!preview) return;
    const { task, run } = preview;
    setExecuting(true);
    try {
      const { run: started } = await databaseMaintenanceApi.executeCleanup({ taskId: task.id, previewRunId: run.id, confirm: true });
      setConfirming(false);
      setPreview(null);
      onChanged();
      follow(task, started, (done) => {
        load();
        onChanged();
        const removed = done.report?.deleted ?? 0;
        notify(done.status === 'failed' ? done.errorSummary || 'The clean-up failed.' : `${formatCount(removed)} records removed. ${done.summary}`, {
          title: done.status === 'completed' ? `${task.name}: done` : `${task.name}: ${RUN_STATUS_LABELS[done.status].toLowerCase()}`,
          variant: done.status === 'completed' ? 'success' : 'info',
        });
      });
    } catch (err) {
      setConfirming(false);
      notify(readApiError(err).message, { title: 'Couldn’t run the clean-up', variant: 'error' });
    } finally {
      setExecuting(false);
    }
  };

  if (error && !tasks) {
    return (
      <EmptyState
        icon={<AlertCircle size={26} />}
        title="Couldn’t load the clean-up tasks"
        action={
          <button type="button" className="btn btn--ghost" onClick={load}>
            Try again
          </button>
        }
      >
        {error}
      </EmptyState>
    );
  }
  if (!tasks) {
    return (
      <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading clean-up tasks">
        <span className="skeleton" />
        <span className="skeleton" />
        <span className="skeleton" />
      </div>
    );
  }

  const reportEligible = preview?.run.report?.eligible ?? 0;

  return (
    <div className="dbm-tab">
      <p className="dbm-intro">
        <Sparkles size={16} aria-hidden="true" />
        <span>
          Every clean-up starts with a preview that only counts. Orders, payments, refunds, invoices, reviews and audit logs are never cleaned up. Take a backup
          first if you aren’t sure.
        </span>
      </p>
      {busy && (
        <p className="dbm-note" role="status">
          <Loader2 size={15} className="spin" aria-hidden="true" /> Another maintenance job is running. Clean-ups can start when it has finished.
        </p>
      )}
      <div className="admin-table-wrap">
        <table className="admin-table dbm-table dbm-tasks">
          <thead>
            <tr>
              <th>Task</th>
              <th>Policy</th>
              <th>Status</th>
              <th>Last run</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {tasks.map((task) => {
              const job = working[task.id];
              const jobRun = job && job !== 'starting' ? job : null;
              return (
                <tr key={task.id}>
                  <td data-label="Task">
                    <div className="dbm-cell">
                      <strong>{task.name}</strong>
                      <small className="dbm-muted">{task.description}</small>
                      <span className="dbm-chip">{CATEGORY_LABELS[task.category]}</span>
                    </div>
                  </td>
                  <td data-label="Policy">
                    <small>{task.policy}</small>
                  </td>
                  <td data-label="Status">
                    <div className="dbm-cell">
                      <span className={`dbm-badge ${task.settings.enabled ? 'dbm-badge--ok' : 'dbm-badge--off'}`}>{task.settings.enabled ? 'On' : 'Off'}</span>
                      <small className="dbm-muted">
                        {task.reportOnly ? 'Report only' : task.settings.autoRun ? `Runs by itself ${task.frequency}` : 'Runs by hand'}
                        {task.settings.retentionDays !== null && ` · ${task.settings.retentionDays} days`}
                      </small>
                    </div>
                  </td>
                  <td data-label="Last run">
                    {jobRun ? (
                      <span className="dbm-running">
                        <Loader2 size={14} className="spin" aria-hidden="true" /> {progressText(jobRun.progress) || 'Working…'}
                      </span>
                    ) : task.lastRun ? (
                      <div className="dbm-cell">
                        <span className={`dbm-badge dbm-badge--${task.lastRun.status}`}>{RUN_STATUS_LABELS[task.lastRun.status]}</span>
                        <small className="dbm-muted" title={formatDateTime(task.lastRun.at)}>
                          {relativeTime(task.lastRun.at)} · {formatCount(task.lastRun.deleted)} removed
                        </small>
                      </div>
                    ) : (
                      <small className="dbm-muted">Never</small>
                    )}
                  </td>
                  <td className="admin-table__actions">
                    <div className="dbm-actions">
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => startPreview(task)} disabled={Boolean(job) || busy}>
                        {job === 'starting' ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />} Preview
                      </button>
                      {!task.reportOnly && (
                        <button
                          type="button"
                          className="btn btn--primary btn--sm"
                          onClick={() => startRun(task)}
                          disabled={Boolean(job) || busy || !task.settings.enabled}
                          title={task.settings.enabled ? undefined : 'Switch the task on in its settings first'}
                        >
                          <Play size={14} aria-hidden="true" /> Run clean-up
                        </button>
                      )}
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setHistoryFor(task)} aria-label={`History of ${task.name}`}>
                        <History size={14} aria-hidden="true" /> History
                      </button>
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfiguring(task)} aria-label={`Settings of ${task.name}`}>
                        <Settings2 size={14} aria-hidden="true" /> Configure
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Modal
        open={Boolean(preview) && !confirming}
        wide
        title={preview ? `Preview: ${preview.task.name}` : ''}
        description={preview ? `Made ${formatDateTime(preview.run.startedAt)}. Nothing has been deleted.` : undefined}
        onClose={() => setPreview(null)}
        footer={
          preview && (
            <>
              <button type="button" className="btn btn--ghost" onClick={() => setPreview(null)}>
                Close
              </button>
              {!preview.task.reportOnly && (
                <button
                  type="button"
                  className="btn btn--danger"
                  onClick={() => setConfirming(true)}
                  disabled={!preview.task.settings.enabled || reportEligible === 0 || busy}
                  title={reportEligible === 0 ? 'Nothing to remove' : undefined}
                >
                  <Play size={15} aria-hidden="true" /> Run clean-up
                </button>
              )}
            </>
          )
        }
      >
        {preview?.run.report && <CleanupReportView report={preview.run.report} executed={false} />}
        {preview?.task.reportOnly && <p className="dbm-muted">This task only reports. Deal with what it found from the relevant admin page.</p>}
      </Modal>

      <ConfirmDialog
        open={confirming}
        title={`Run “${preview?.task.name ?? ''}”?`}
        message={`About ${formatCount(reportEligible)} records will be permanently removed, exactly by the rules in the preview (checked again as they go). This can’t be undone except by restoring a backup.`}
        confirmLabel="Remove them"
        busy={executing}
        onConfirm={execute}
        onCancel={() => setConfirming(false)}
      />

      {historyFor && <HistoryModal task={historyFor} onClose={() => setHistoryFor(null)} />}
      {configuring && (
        <SettingsModal
          task={configuring}
          onClose={() => setConfiguring(null)}
          onSaved={() => {
            setConfiguring(null);
            load();
            onChanged();
          }}
        />
      )}
    </div>
  );
}

function HistoryModal({ task, onClose }: { task: CleanupTask; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ runs: MaintenanceRun[]; pages: number } | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError('');
    databaseMaintenanceApi
      .cleanupHistory({ taskId: task.id, page, limit: 10 })
      .then((res) => live && setData({ runs: res.runs, pages: res.pages }))
      .catch((err) => live && setError(readApiError(err).message));
    return () => {
      live = false;
    };
  }, [task.id, page]);

  return (
    <Modal open wide title={`History: ${task.name}`} description="Previews and clean-ups, newest first." onClose={onClose}>
      {error ? (
        <p className="dbm-note dbm-note--error" role="alert">
          <AlertCircle size={15} aria-hidden="true" /> {error}
        </p>
      ) : !data ? (
        <div className="acc-skeleton-lines" aria-busy="true">
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : data.runs.length === 0 ? (
        <p className="dbm-muted">Nothing yet. Previews and clean-ups of this task appear here.</p>
      ) : (
        <>
          <ul className="dbm-runs">
            {data.runs.map((run) => (
              <li key={run.id}>
                <button type="button" className="dbm-runs__head" aria-expanded={open === run.id} onClick={() => setOpen(open === run.id ? null : run.id)}>
                  <span className={`dbm-badge dbm-badge--${run.status}`}>{RUN_STATUS_LABELS[run.status]}</span>
                  <strong>{run.kind === 'cleanup_preview' ? 'Preview' : 'Clean-up'}</strong>
                  <span className="dbm-muted">
                    {formatDateTime(run.startedAt)} · {run.trigger === 'scheduled' ? 'automatic' : run.initiatedBy?.name ?? run.trigger} · {formatDuration(run.durationMs)}
                  </span>
                </button>
                {open === run.id && (
                  <div className="dbm-runs__body">
                    <p>{run.summary}</p>
                    {run.errorSummary && <p className="dbm-note dbm-note--error">{run.errorSummary}</p>}
                    {run.report && <CleanupReportView report={run.report} executed={run.kind === 'cleanup'} />}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <Pager page={page} pages={data.pages} disabled={false} onPage={setPage} />
        </>
      )}
    </Modal>
  );
}

function SettingsModal({ task, onClose, onSaved }: { task: CleanupTask; onClose: () => void; onSaved: () => void }) {
  const { notify } = useShop();
  const [form, setForm] = useState<CleanupTaskSettings>(task.settings);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const range = task.retention;
  const days = form.retentionDays;
  const daysInvalid = range !== null && (days === null || !Number.isInteger(days) || days < range.min || days > range.max);

  const save = async () => {
    if (daysInvalid) return;
    setSaving(true);
    setError('');
    try {
      await databaseMaintenanceApi.updateCleanupSettings({
        tasks: { [task.id]: { enabled: form.enabled, ...(!task.reportOnly && { autoRun: form.autoRun }), ...(range && { retentionDays: form.retentionDays ?? range.default }) } },
      });
      notify('The clean-up settings were saved.', { title: task.name, variant: 'success' });
      onSaved();
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={`Settings: ${task.name}`}
      description={task.policy}
      busy={saving}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="button" className="btn btn--primary" onClick={save} disabled={saving || daysInvalid}>
            {saving && <Loader2 size={15} className="spin" aria-hidden="true" />} Save
          </button>
        </>
      }
    >
      <div className="dbm-form">
        <label className="dbm-switch">
          <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
          <span>
            <strong>Task switched on</strong>
            <small>Off: it can still be previewed, but never runs.</small>
          </span>
        </label>
        {!task.reportOnly && (
          <label className="dbm-switch">
            <input type="checkbox" checked={form.autoRun} disabled={!form.enabled} onChange={(e) => setForm({ ...form, autoRun: e.target.checked })} />
            <span>
              <strong>Run by itself ({task.frequency})</strong>
              <small>Automatic runs use the same rules and are recorded in the history.</small>
            </span>
          </label>
        )}
        {range && (
          <label className="dbm-field">
            <span>Keep for (days)</span>
            <input
              type="number"
              inputMode="numeric"
              min={range.min}
              max={range.max}
              value={days ?? ''}
              aria-invalid={daysInvalid}
              onChange={(e) => setForm({ ...form, retentionDays: e.target.value === '' ? null : Number(e.target.value) })}
            />
            <small className={daysInvalid ? 'dbm-error' : 'dbm-muted'}>
              Between {range.min} and {range.max} days. Recommended: {range.default}.
            </small>
          </label>
        )}
        {error && (
          <p className="dbm-note dbm-note--error" role="alert">
            <AlertCircle size={15} aria-hidden="true" /> {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
