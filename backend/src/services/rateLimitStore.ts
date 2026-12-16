import type { ClientRateLimitInfo, IncrementResponse, Options, Store } from 'express-rate-limit';
import RateLimitHit from '../models/RateLimitHit.ts';

// Where the rate limits keep their counts (docs/SECURITY.md).
//
//   RATE_LIMIT_STORE=memory (default): in this server's memory. Fast and enough for one server, which is
//     how ShopSphere runs (Render, one instance). Counts start again when the server restarts.
//   RATE_LIMIT_STORE=mongo: in MongoDB (collection ratelimithits), shared by every instance, so running
//     two servers doesn't double each limit. One small write per counted request.

export const useSharedStore = () => process.env.RATE_LIMIT_STORE === 'mongo';

/** A counter per client and limiter in MongoDB. Each increment is one atomic update, so parallel requests count right. */
export class MongoRateLimitStore implements Store {
  windowMs = 15 * 60_000;
  /** Not local: another instance can see and change the same counts. */
  localKeys = false;
  prefix: string;

  constructor(prefix: string) {
    this.prefix = `${prefix}:`;
  }

  init(options: Options) {
    this.windowMs = options.windowMs;
  }

  private id(key: string) {
    return this.prefix + key;
  }

  async get(key: string): Promise<ClientRateLimitInfo | undefined> {
    const doc = await RateLimitHit.findById(this.id(key)).lean();
    if (!doc || doc.resetAt.getTime() <= Date.now()) return undefined;
    return { totalHits: doc.hits, resetTime: doc.resetAt };
  }

  async increment(key: string): Promise<IncrementResponse> {
    const now = new Date();
    // A window that has ended (or never started) starts again at 1; otherwise one more.
    const expired = { $or: [{ $eq: [{ $type: '$resetAt' }, 'missing'] }, { $lte: ['$resetAt', now] }] };
    const doc = await RateLimitHit.findOneAndUpdate(
      { _id: this.id(key) },
      [
        {
          $set: {
            hits: { $cond: [expired, 1, { $add: ['$hits', 1] }] },
            resetAt: { $cond: [expired, new Date(now.getTime() + this.windowMs), '$resetAt'] },
          },
        },
      ],
      { upsert: true, returnDocument: 'after', lean: true, updatePipeline: true },
    );
    return { totalHits: doc!.hits, resetTime: doc!.resetAt };
  }

  async decrement(key: string) {
    await RateLimitHit.updateOne({ _id: this.id(key), hits: { $gt: 0 } }, { $inc: { hits: -1 } });
  }

  async resetKey(key: string) {
    await RateLimitHit.deleteOne({ _id: this.id(key) });
  }

  async resetAll() {
    await RateLimitHit.deleteMany({ _id: { $regex: `^${this.prefix.replace(/[^\w]/g, '\\$&')}` } });
  }
}
