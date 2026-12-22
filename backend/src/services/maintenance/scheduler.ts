// The maintenance scheduler (docs/DATABASE_MAINTENANCE.md, "Scheduling"): every MAINTENANCE_SCHEDULER_INTERVAL_SECONDS
// (default 60) it starts a due backup schedule, else a due automatic clean-up. One heavy job at a time, on any server
// (the lock in state.ts). At start it tidies up after a server that stopped mid-job.

import { maintenanceConfig } from '../../config/databaseMaintenance.ts';
import MaintenanceState from '../../models/MaintenanceState.ts';
import { recoverBackups } from './backups.ts';
import { runDueCleanups } from './cleanup.ts';
import { dropAllStaging } from './restore.ts';
import { runDueSchedules } from './schedules.ts';
import { currentLock, failStaleRuns, safeError } from './state.ts';

/** After a restart: stale runs failed, backups and staging collections cleaned up, maintenance mode switched off. */
export const recoverMaintenance = async () => {
  try {
    const stale = await failStaleRuns();
    await recoverBackups();
    await dropAllStaging();
    if (!(await currentLock())) {
      const res = await MaintenanceState.updateOne({ _id: 'mode', on: true }, { $set: { on: false, reason: null, owner: null } });
      if (res.modifiedCount) console.warn('⚠️  Maintenance mode was left on by a stopped restore: switched off');
    }
    if (stale) console.warn(`⚠️  ${stale} maintenance job(s) were interrupted by a restart and marked failed`);
  } catch (err) {
    console.error('[maintenance] Recovery at start failed:', safeError(err));
  }
};

export const startMaintenanceScheduler = ({ everyMs = maintenanceConfig().schedulerEveryMs } = {}) => {
  let stopped = false;
  let running: Promise<void> = Promise.resolve();
  const tick = () => {
    if (stopped) return;
    running = running.then(async () => {
      if (stopped) return;
      try {
        await runDueSchedules();
        await runDueCleanups();
      } catch (err) {
        console.error('[maintenance] Scheduler tick failed:', safeError(err));
      }
    });
  };
  running = recoverMaintenance().then(() => undefined);
  tick();
  const timer = setInterval(tick, everyMs);
  timer.unref?.();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await running;
  };
};
