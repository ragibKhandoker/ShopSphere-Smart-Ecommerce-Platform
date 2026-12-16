import { accountPrivacyConfig } from '../config/accountPrivacy.ts';
import { processDeletions, sendDeletionReminders } from './accountClosure.ts';
import { expireExports, processExports } from './dataExports.ts';

// The background work of data downloads and account closing (docs/ACCOUNT_DATA.md), started by server.js.
// Every ACCOUNT_JOBS_INTERVAL_SECONDS (default 60):
//
//   1. deletes the files of downloads whose period is over
//   2. makes the downloads that are waiting (also those a restart interrupted)
//   3. emails the reminder before a deletion
//   4. deletes the accounts whose grace period is over, and tries failed deletions again
//
// Each part claims its work in MongoDB, so several servers can run this side by side.

/** One round of every job. Never throws. */
export const runAccountJobs = async () => {
  const jobs: [string, () => Promise<unknown>][] = [
    ['expire exports', () => expireExports()],
    ['exports', () => processExports()],
    ['deletion reminders', () => sendDeletionReminders()],
    ['deletions', () => processDeletions()],
  ];
  for (const [name, job] of jobs) {
    try {
      await job();
    } catch (err) {
      console.error(`[account-jobs] ${name} failed:`, (err as Error).message);
    }
  }
};

/** Starts the rounds. The function it returns stops them, after the round that is running. */
export const startAccountJobs = ({ everyMs = accountPrivacyConfig().jobIntervalMs } = {}) => {
  let stopped = false;
  let current: Promise<void> = Promise.resolve();
  const tick = () => {
    if (stopped) return;
    current = current.then(() => (stopped ? undefined : runAccountJobs()));
  };
  tick();
  const timer = setInterval(tick, everyMs);
  timer.unref?.();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await current;
  };
};
