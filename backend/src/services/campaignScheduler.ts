import Campaign, { HISTORY_KEPT, LIVE_STATUSES } from '../models/Campaign.ts';
import { intFromEnv } from '../utils/otp.ts';
import { campaignsChanged, syncLines } from './campaigns.ts';

// Moves campaigns on by the clock (docs/CAMPAIGNS.md): scheduled → active when their start has come,
// scheduled / active / paused → completed when their end has passed. Started by server.js every
// CAMPAIGN_SCHEDULER_INTERVAL_SECONDS (default 30); an outside cron can call POST /api/v1/campaigns/schedule/run.
//
// Only the saved status is moved on here: prices never wait for it. Whether a campaign gives its prices is
// always worked out from its window and the server's clock (models/Campaign.ts statusAt), so a sleeping
// server, a serverless host or a scheduler that is late changes nothing about what customers pay.
//
// Several servers may run this at once: every change is one conditional update ({ _id, status: <old> }), so
// only one of them makes it and writes it into the history. No lock is needed.

const BATCH = 100;

/** One round. Returns what it moved on. Never throws. */
export const runCampaignSchedule = async (now = new Date()) => {
  const moved = { started: 0, completed: 0 };
  try {
    const toStart = await Campaign.find({ isDeleted: false, status: 'scheduled', startAt: { $lte: now }, endAt: { $gt: now } })
      .select('_id startAt endAt status')
      .limit(BATCH)
      .lean();
    for (const c of toStart) {
      const done = await Campaign.updateOne(
        { _id: c._id, status: 'scheduled' },
        { $set: { status: 'active' }, $push: { history: { $each: [{ status: 'active', at: now, note: 'Started on schedule' }], $slice: -HISTORY_KEPT } } },
        { timestamps: false },
      );
      if (done.modifiedCount) moved.started++;
    }

    const toEnd = await Campaign.find({ isDeleted: false, status: { $in: [...LIVE_STATUSES, 'paused'] }, endAt: { $lte: now } })
      .select('_id startAt endAt status')
      .limit(BATCH)
      .lean();
    for (const c of toEnd) {
      const done = await Campaign.updateOne(
        { _id: c._id, status: c.status },
        { $set: { status: 'completed' }, $push: { history: { $each: [{ status: 'completed', at: now, note: 'Ended on schedule' }], $slice: -HISTORY_KEPT } } },
        { timestamps: false },
      );
      if (done.modifiedCount) {
        moved.completed++;
        await syncLines({ ...c, status: 'completed' });
      }
    }
    if (moved.started || moved.completed) {
      campaignsChanged();
      console.log(`[campaigns] ${moved.started} started, ${moved.completed} completed`);
    }
  } catch (err) {
    console.error('[campaigns] schedule round failed:', (err as Error).message);
  }
  return moved;
};

/** Starts the rounds. The function it returns stops them, after the round that is running. */
export const startCampaignScheduler = ({ everyMs = intFromEnv('CAMPAIGN_SCHEDULER_INTERVAL_SECONDS', 30, 5, 3600) * 1000 } = {}) => {
  let stopped = false;
  let current: Promise<unknown> = Promise.resolve();
  const tick = () => {
    if (stopped) return;
    current = current.then(() => (stopped ? undefined : runCampaignSchedule()));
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
