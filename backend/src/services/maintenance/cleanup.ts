// Data clean-up (docs/DATABASE_MAINTENANCE.md): the tasks with their settings and history, previews and runs. Previews
// and runs work in the background (never inside the request): the API answers with the run, the page follows it.
//
// A clean-up from the dashboard needs a finished preview of the same task from the last 30 minutes and an explicit
// confirmation. Scheduled and command-line runs make their own preview first, in the same run.

import type { CleanupReport, CleanupTask, CleanupTaskId, MaintenanceRunStatus, MaintenanceTrigger } from '@shopsphere/shared';
import { CLEANUP_TASKS, taskDefinition } from '../../config/databaseMaintenance.ts';
import MaintenanceRun from '../../models/MaintenanceRun.ts';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { audit } from '../auditLog.ts';
import { TASK_RUNNERS, type TaskContext } from './cleanupTasks.ts';
import { claimAutoRun, cleanupSettings, currentLock, finishRun, safeError, setRunProgress, startLockedJob, startRun, withLock } from './state.ts';

export const PREVIEW_MAX_AGE_MS = 30 * 60_000;
const DAY = 86_400_000;

const policyOf = (id: CleanupTaskId, retentionDays: number | null) => {
  switch (id) {
    case 'expired_sessions':
      return 'Removed once past their expiry time';
    case 'expired_tokens':
      return 'Removed once past their expiry time';
    case 'old_read_notifications':
      return `Read more than ${retentionDays} days ago; unread, order, payment and security notices kept`;
    case 'orphaned_wishlist_items':
    case 'orphaned_cart_items':
      return 'The product or account no longer exists (checked twice)';
    case 'orphaned_local_uploads':
      return `Not referred to anywhere and older than ${retentionDays} days`;
    case 'expired_promotions':
      return `Expired more than ${retentionDays} days ago and never used (report only)`;
  }
};

export const listTasks = async (): Promise<BeforeJson<CleanupTask>[]> => {
  const settings = await cleanupSettings();
  const [previews, runs] = await Promise.all([
    MaintenanceRun.aggregate([
      { $match: { kind: 'cleanup_preview', status: 'completed' } },
      { $sort: { startedAt: -1 } },
      { $group: { _id: '$taskId', runId: { $first: '$_id' }, at: { $first: '$completedAt' }, eligible: { $first: '$report.eligible' } } },
    ]),
    MaintenanceRun.aggregate([
      { $match: { kind: 'cleanup', status: { $ne: 'running' } } },
      { $sort: { startedAt: -1 } },
      { $group: { _id: '$taskId', runId: { $first: '$_id' }, at: { $first: '$startedAt' }, status: { $first: '$status' }, deleted: { $first: '$report.deleted' } } },
    ]),
  ]);
  const previewOf = new Map(previews.map((p) => [p._id, p]));
  const runOf = new Map(runs.map((r) => [r._id, r]));
  return CLEANUP_TASKS.map((t) => {
    const p = previewOf.get(t.id);
    const r = runOf.get(t.id);
    return {
      id: t.id,
      name: t.name,
      category: t.category,
      description: t.description,
      policy: policyOf(t.id, settings[t.id].retentionDays),
      reportOnly: t.reportOnly,
      retention: t.retention,
      frequency: t.frequency,
      settings: settings[t.id],
      lastPreview: p ? { runId: String(p.runId), at: p.at, eligible: p.eligible ?? 0 } : null,
      lastRun: r ? { runId: String(r.runId), at: r.at, status: r.status as MaintenanceRunStatus, deleted: r.deleted ?? 0 } : null,
    };
  });
};

const emptyReport = (): CleanupReport => ({ targets: [], scanned: 0, eligible: 0, excluded: 0, deleted: 0, skipped: 0, errors: [], estimatedBytes: null, risks: [] });

/** Runs a task (preview or execute) inside the given run, and finishes the run with its report. Never throws. */
export const runTask = async (runId: string, taskId: CleanupTaskId, execute: boolean) => {
  const settings = await cleanupSettings();
  const def = taskDefinition(taskId);
  let steps = 0;
  const ctx: TaskContext = {
    execute: execute && !def.reportOnly,
    retentionDays: settings[taskId].retentionDays,
    now: new Date(),
    onProgress: async (step) => {
      steps += 1;
      await setRunProgress(runId, { done: steps, total: steps + 1, step });
    },
  };
  try {
    const result = await TASK_RUNNERS[taskId](ctx);
    const report = emptyReport();
    report.targets = result.targets;
    report.errors = result.errors;
    report.risks = result.risks;
    for (const t of result.targets) {
      report.scanned += t.scanned;
      report.eligible += t.eligible;
      report.excluded += t.excluded;
      report.deleted += t.deleted;
      if (t.estimatedBytes !== null) report.estimatedBytes = (report.estimatedBytes ?? 0) + t.estimatedBytes;
    }
    // In a run, what was eligible in the scan but stayed (it changed meanwhile, or failed) counts as skipped.
    report.skipped = ctx.execute ? Math.max(0, report.eligible - report.deleted) : 0;
    const status = report.errors.length ? (report.deleted > 0 ? 'partial' : 'failed') : 'completed';
    const summary = ctx.execute
      ? `${report.deleted.toLocaleString('en-US')} removed, ${report.skipped.toLocaleString('en-US')} skipped${report.errors.length ? `, ${report.errors.length} errors` : ''}`
      : `${report.eligible.toLocaleString('en-US')} eligible, ${report.excluded.toLocaleString('en-US')} kept`;
    await finishRun(runId, { status, summary, report, errorSummary: report.errors.length ? report.errors.slice(0, 5).join('; ') : null });
    return { status, report };
  } catch (err) {
    console.error(`[maintenance] Clean-up ${taskId} failed:`, safeError(err));
    await finishRun(runId, { status: 'failed', summary: 'Failed', report: emptyReport(), errorSummary: safeError(err) });
    return { status: 'failed' as const, report: emptyReport() };
  }
};

export type CleanupProblem = 'busy' | 'disabled' | 'report_only' | 'preview_required';

/** Starts a preview in the background. Previews change nothing and need no lock; one per task at a time. */
export const startPreview = async (taskId: CleanupTaskId, trigger: MaintenanceTrigger, userId: string | null): Promise<{ ok: true; runId: string } | { ok: false; problem: CleanupProblem; runId?: string }> => {
  const running = await MaintenanceRun.findOne({ kind: 'cleanup_preview', taskId, status: 'running' }).select('_id').lean();
  if (running) return { ok: false, problem: 'busy', runId: String(running._id) };
  const def = taskDefinition(taskId);
  const runId = await startRun({ kind: 'cleanup_preview', name: `Preview: ${def.name}`, trigger, userId, taskId });
  void runTask(runId, taskId, false);
  return { ok: true, runId };
};

/** Checks that a run may follow this preview. */
export const checkPreview = async (taskId: CleanupTaskId, previewRunId: string) => {
  const preview = await MaintenanceRun.findById(previewRunId).select('kind taskId status completedAt').lean().catch(() => null);
  return Boolean(
    preview &&
      preview.kind === 'cleanup_preview' &&
      preview.taskId === taskId &&
      preview.status === 'completed' &&
      preview.completedAt &&
      Date.now() - new Date(preview.completedAt).getTime() <= PREVIEW_MAX_AGE_MS,
  );
};

/** Starts a clean-up in the background, holding the maintenance lock. */
export const startCleanup = async (
  taskId: CleanupTaskId,
  { previewRunId, trigger, userId }: { previewRunId: string | null; trigger: MaintenanceTrigger; userId: string | null },
): Promise<{ ok: true; runId: string } | { ok: false; problem: CleanupProblem }> => {
  const def = taskDefinition(taskId);
  if (def.reportOnly) return { ok: false, problem: 'report_only' };
  if (!(await cleanupSettings())[taskId].enabled) return { ok: false, problem: 'disabled' };
  if (trigger === 'manual' && !(previewRunId && (await checkPreview(taskId, previewRunId)))) return { ok: false, problem: 'preview_required' };
  if (await currentLock()) return { ok: false, problem: 'busy' };
  const runId = await startRun({ kind: 'cleanup', name: def.name, trigger, userId, taskId });
  const started = await startLockedJob(runId, 'cleanup', def.name, async () => {
    const { report, status } = await runTask(runId, taskId, true);
    audit(null, {
      action: 'database.cleanup_executed',
      category: 'business',
      severity: 'medium',
      status: status === 'failed' ? 'FAILED' : 'SUCCESS',
      description: `Data clean-up “${def.name}”: ${report.deleted} removed`,
      actor: userId ? { id: userId } : null,
      resourceType: 'maintenance',
      resourceId: runId,
      metadata: { taskId, trigger, deleted: report.deleted, skipped: report.skipped, errors: report.errors.length },
    });
  });
  if (!started) {
    await finishRun(runId, { status: 'failed', summary: 'Not started: another maintenance job is running', errorSummary: 'Busy' });
    return { ok: false, problem: 'busy' };
  }
  return { ok: true, runId };
};

/** Command line: preview, or preview and execute, in the foreground. */
export const runCleanupNow = async (taskId: CleanupTaskId, execute: boolean) => {
  const def = taskDefinition(taskId);
  if (!execute || def.reportOnly) {
    const runId = await startRun({ kind: 'cleanup_preview', name: `Preview: ${def.name}`, trigger: 'cli', taskId });
    return { runId, ...(await runTask(runId, taskId, false)) };
  }
  if (!(await cleanupSettings())[taskId].enabled) throw new Error(`The task ${taskId} is switched off in the clean-up settings`);
  const runId = await startRun({ kind: 'cleanup', name: def.name, trigger: 'cli', taskId });
  const result = await withLock(runId, 'cleanup', def.name, () => runTask(runId, taskId, true));
  if (!result.ok) {
    await finishRun(runId, { status: 'failed', summary: 'Not started: another maintenance job is running', errorSummary: 'Busy' });
    throw new Error('Another maintenance job is running. Try again when it has finished.');
  }
  return { runId, ...result.value };
};

/** Scheduler: tasks switched on for automatic runs whose period has passed. One at a time; skipped while busy. */
export const runDueCleanups = async () => {
  const settings = await cleanupSettings();
  for (const def of CLEANUP_TASKS) {
    const s = settings[def.id];
    if (!s.enabled || !s.autoRun || def.reportOnly) continue;
    if (await currentLock()) return;
    const period = def.frequency === 'daily' ? DAY : 7 * DAY;
    if (!(await claimAutoRun(def.id, new Date(Date.now() - period + 5 * 60_000)))) continue;
    const res = await startCleanup(def.id, { previewRunId: null, trigger: 'scheduled', userId: null });
    // Only one heavy job at a time: the next task waits for the next tick.
    if (res.ok) return;
  }
};
