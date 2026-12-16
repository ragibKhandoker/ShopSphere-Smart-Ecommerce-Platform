import mongoose from 'mongoose';

// One rate-limit counter: how many requests one client made to one limiter in the current window.
// Only used with RATE_LIMIT_STORE=mongo (services/rateLimitStore.ts), so every server instance sees the
// same counts. MongoDB deletes a counter by itself shortly after its window ends (TTL index).

export interface RateLimitHitDoc {
  /** "<limiter>:<client key>", e.g. "LOGIN_RATE_LIMIT:203.0.113.7". */
  _id: string;
  hits: number;
  resetAt: Date;
}

const rateLimitHitSchema = new mongoose.Schema<RateLimitHitDoc>(
  {
    _id: { type: String, required: true },
    hits: { type: Number, required: true, default: 0 },
    resetAt: { type: Date, required: true },
  },
  { versionKey: false, collection: 'ratelimithits' },
);

rateLimitHitSchema.index({ resetAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model<RateLimitHitDoc>('RateLimitHit', rateLimitHitSchema);
