import crypto from 'node:crypto';
import mongoose from 'mongoose';
import ReferralQuota from '../models/ReferralQuota.ts';
import { DAY_MS, dayOf, today } from '../utils/days.ts';
import { mailbox } from '../utils/mailbox.ts';

// How many invitations may still be sent (models/ReferralQuota.ts).

export interface Place {
  key: string;
  use: mongoose.Types.ObjectId;
}

/** Takes one of `limit` places, or null when they are all taken. `since`: older ones no longer count. */
const take = async (key: string, limit: number, expiresAt: Date, since?: Date): Promise<Place | null> => {
  if (since) await ReferralQuota.updateOne({ _id: key }, { $pull: { uses: { at: { $lte: since } } } });
  const use = new mongoose.Types.ObjectId();
  const put = async (upsert: boolean) => {
    const res = await ReferralQuota.updateOne(
      { _id: key, [`uses.${limit - 1}`]: { $exists: false } },
      { $push: { uses: { _id: use, at: new Date() } }, $max: { expiresAt } },
      { upsert },
    );
    return res.modifiedCount + res.upsertedCount > 0;
  };
  try {
    if (await put(true)) return { key, use };
  } catch (err) {
    // The row is there already: it is full, or another request made it a moment ago.
    if ((err as { code?: number }).code !== 11000) throw err;
    if (await put(false)) return { key, use };
  }
  return null;
};

const dayKey = (userId: string) => `day:${userId}:${dayOf(Date.now())}`;

export const takeToday = (userId: string, limit: number) => take(dayKey(userId), limit, new Date(today() + 2 * DAY_MS));

export const takeForAddress = (email: string, limit: number, days: number) =>
  take(
    `to:${crypto.createHash('sha256').update(mailbox(email)).digest('hex')}`,
    limit,
    new Date(Date.now() + days * DAY_MS),
    new Date(Date.now() - days * DAY_MS),
  );

/** Nothing was sent after all. */
export const giveBack = (places: Place[]) =>
  Promise.all(places.map((p) => ReferralQuota.updateOne({ _id: p.key }, { $pull: { uses: { _id: p.use } } })));

export const limitOf = async (userId: string, daily: number) => {
  const row = (await ReferralQuota.findById(dayKey(userId)).lean()) as { uses: unknown[] } | null;
  const usedToday = row?.uses.length ?? 0;
  return { daily, usedToday, remaining: Math.max(0, daily - usedToday), resetsAt: new Date(today() + DAY_MS) };
};
