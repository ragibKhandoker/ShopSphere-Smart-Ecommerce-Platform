import type mongoose from 'mongoose';
import UnknownSignIn from '../models/UnknownSignIn.ts';
import User from '../models/User.js';
import { hashOtp, intFromEnv } from '../utils/otp.ts';

// Pauses password sign-in for 15 minutes after 5 wrong passwords in a row (docs/ACCOUNT_LOCKOUT.md).
//
//   takeAttempt()    before the password is compared: counts the try, or refuses it during a pause
//   clearAttempts()  the password was right, or was replaced: starts from zero again
//
// A try is counted before its password is checked, in one atomic update. So however many requests arrive
// at once, no more than 5 passwords are ever compared between two pauses.

/** Read on each call, so tests and .env changes apply without code changes. */
export const signInLockConfig = () => ({
  maxAttempts: intFromEnv('LOGIN_MAX_ATTEMPTS', 5, 3, 20),
  lockMs: intFromEnv('LOGIN_LOCK_MINUTES', 15, 1, 24 * 60) * 60_000,
});

/** Wrong passwords this old are forgotten. Longer than the longest pause. */
const FORGET_MS = 25 * 60 * 60_000;

/** Whose sign-in it is: an account, or an email that has none. */
export type SignInTarget = { userId: mongoose.Types.ObjectId } | { email: string };

export type Attempt =
  /** `lockedUntil`: this was the last try, so if it is wrong the pause has begun. */
  | { allowed: true; attemptsLeft: number; lockedUntil: Date | null }
  | { allowed: false; lockedUntil: Date };

interface Counters {
  failedLoginAttempts: number;
  lockedUntil: Date | null;
}

const emailHash = (email: string) => hashOtp('sign-in', email);

/** The next count. An ended pause, or tries from long ago, start a new series. */
const countOne = (now: Date, { maxAttempts, lockMs }: ReturnType<typeof signInLockConfig>) => [
  {
    $set: {
      failedLoginAttempts: {
        $cond: [
          {
            $or: [
              { $ne: [{ $ifNull: ['$lockedUntil', null] }, null] },
              { $lte: [{ $ifNull: ['$lastFailedLoginAt', null] }, new Date(now.getTime() - FORGET_MS)] },
            ],
          },
          1,
          { $add: [{ $ifNull: ['$failedLoginAttempts', 0] }, 1] },
        ],
      },
      lastFailedLoginAt: now,
    },
  },
  { $set: { lockedUntil: { $cond: [{ $gte: ['$failedLoginAttempts', maxAttempts] }, new Date(now.getTime() + lockMs), null] } } },
];

const COUNTERS = '+failedLoginAttempts +lockedUntil';

const countForUser = async (userId: mongoose.Types.ObjectId, now: Date, cfg: ReturnType<typeof signInLockConfig>) =>
  (await User.findOneAndUpdate({ _id: userId, $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }] }, countOne(now, cfg), {
    returnDocument: 'after',
    updatePipeline: true,
    // Trying a password is not an edit of the profile.
    timestamps: false,
  })
    .select(COUNTERS)
    .lean()) as Counters | null;

const countForUnknown = async (email: string, now: Date, cfg: ReturnType<typeof signInLockConfig>) => {
  const hash = emailHash(email);
  try {
    return (await UnknownSignIn.findOneAndUpdate(
      { emailHash: hash, $or: [{ lockedUntil: null }, { lockedUntil: { $lte: now } }] },
      [...countOne(now, cfg), { $set: { emailHash: hash, expiresAt: new Date(now.getTime() + FORGET_MS) } }],
      { returnDocument: 'after', updatePipeline: true, upsert: true },
    ).lean()) as Counters | null;
  } catch (err) {
    // The row exists but is paused, or another request created it at the same moment.
    if ((err as { code?: number }).code === 11000) return null;
    throw err;
  }
};

export const takeAttempt = async (target: SignInTarget): Promise<Attempt> => {
  const cfg = signInLockConfig();
  // More than one round only when something else changed the row in between.
  for (let round = 0; round < 5; round++) {
    const now = new Date();
    const counted = 'userId' in target ? await countForUser(target.userId, now, cfg) : await countForUnknown(target.email, now, cfg);
    if (counted) {
      return {
        allowed: true,
        attemptsLeft: Math.max(0, cfg.maxAttempts - counted.failedLoginAttempts),
        lockedUntil: counted.lockedUntil,
      };
    }
    const row = (
      'userId' in target
        ? await User.findById(target.userId).select(COUNTERS).lean()
        : await UnknownSignIn.findOne({ emailHash: emailHash(target.email) }).lean()
    ) as Counters | null;
    if (row?.lockedUntil && row.lockedUntil > now) return { allowed: false, lockedUntil: row.lockedUntil };
  }
  // Can't tell, so no password is compared.
  return { allowed: false, lockedUntil: new Date(Date.now() + 1000) };
};

export const clearAttempts = async (target: SignInTarget) => {
  if ('userId' in target) {
    await User.updateOne(
      { _id: target.userId },
      { $set: { failedLoginAttempts: 0, lockedUntil: null, lastFailedLoginAt: null } },
      { timestamps: false },
    );
  } else {
    await UnknownSignIn.deleteOne({ emailHash: emailHash(target.email) });
  }
};
