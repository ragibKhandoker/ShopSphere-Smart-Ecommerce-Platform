# AI product moderation job queue

Every check of a seller's listing runs as a **moderation job** in a background queue. A job combines the policy rules,
the optional moderation provider, the **AI product review** (Claude), copied-photo detection and odd-price detection
into one **unified risk score** (0–100). Then the decision engine settles the listing's status. Admins follow and act on
jobs in the **AI Product Moderation Center** (`/admin/moderation-center`). Sellers see their listing being checked and
can send it for another check.

It extends [Listing moderation](LISTING_MODERATION.md); it doesn't replace it. The rules, the review queue at
`/admin/listing-moderation`, copied photos ([COPIED_PHOTOS.md](COPIED_PHOTOS.md)) and odd prices
([PRICE_ANOMALY.md](PRICE_ANOMALY.md)) all work as before.

## How a listing is checked

1. **Seller saves a listing.**
   - The rules run at once, inside the request. A clear rule rejection is final straight away.
   - If anything slow is needed (the AI review, the moderation provider, photo hashing), a job is queued. The listing's status becomes `checking` and stays off the shop until the job finishes.
   - New and resubmitted listings send the seller a "We're checking your listing" notice.
2. **A worker claims the job.**
   - Claims are atomic, so two workers never take the same job.
   - Jobs are worked by priority (high 1 … low 8), then by age. Resubmits go first, then new listings, then edits and re-analysis.
3. **The worker runs the slow checks.**
   - It asks the moderation provider, hashes the photos and asks the AI reviewer.
   - The AI review of identical content (same text, category and photos) is **reused** for `MODERATION_AI_CACHE_DAYS` days: no second paid call.
4. **The worker computes the unified risk and the final status** (see below), then writes:
   - a `ModerationResult`;
   - the job's outcome;
   - the audit log entry;
   - the notifications.
5. **If a step fails:**
   - Temporary failures (timeout, rate limit, invalid AI answer, provider down) are retried with exponential backoff, up to `MODERATION_AI_MAX_RETRIES` times.
   - A job that keeps crashing becomes `FAILED` after `MODERATION_JOB_MAX_ATTEMPTS` tries (the dead letter). Its listing goes to `pending_review` and the admins get one alert.

Job statuses:

| Status | Meaning |
|---|---|
| `QUEUED` | Waiting for a worker. |
| `PROCESSING` | Being checked. |
| `RETRYING` | A temporary failure; it runs again at `nextRetryAt`. |
| `COMPLETED` | Checked; it has a result. |
| `FAILED` | Out of tries (dead letter). |
| `CANCELLED` | Cancelled by an admin, or the listing was edited or deleted first. |

Job ids are deterministic:
- `<productId>:<rev>` for the check of one saved version;
- `<productId>:<rev>:<n>` for a retry or a re-analysis.

A listing has **at most one active job**, enforced by a unique partial index. Saving a newer version cancels the older job.

## The AI review

`src/services/listingModeration/aiModeration.service.ts`:

- **Provider-independent.** The worker only knows the `AiReviewProvider` interface. The shipped provider is Claude: `@anthropic-ai/sdk`, model `claude-opus-5-5` by default, effort `medium`.
- **Structured output.** The answer is checked against a Zod schema (`AiReviewSchema`), then normalised (values clamped, text shortened).
- **Safe failure.** An answer that doesn't fit is a temporary failure. It is retried, and is never stored as a review.
- **Prompt-injection defence:**
  - The listing is sent as JSON inside `<listing>…</listing>`, with every `<` escaped, so the seller's text can't close the block.
  - The system prompt says that everything inside is untrusted data.
  - Instructions found there are reported (`promptInjectionDetected`), never followed.
- **Refusals.** The server-side refusal fallback is on (`MODERATION_AI_FALLBACKS`). A refusal that still comes back is recorded as `refused`.
- **Advisory only.** The AI's findings become `ai_review` / `ai_category_mismatch` hits (rules `AI-REVIEW` and `AI-CATEGORY`). These can only **flag** a listing or send it to **review**. The AI never rejects or approves a listing, and never writes to the database itself.
- **When the review fails.** If `MODERATION_AI_REQUIRED=true` (the default), a listing whose review couldn't be done is **never approved automatically**: it waits for an admin.
- **Cost tracking.** Token usage and an estimated cost are stored on each job and result. The moderation center shows calls, reused reviews, failures, tokens and cost for the last 30 days.

The AI review is **off** until `MODERATION_AI_PROVIDER=anthropic` is set. A key used by the shopping assistant doesn't start paid reviews on its own. Credentials come from `ANTHROPIC_API_KEY`, or from `ant auth login` on a developer machine.

## Unified risk score

`src/services/listingModeration/moderationOrchestrator.service.ts`:

- **Four signals, each 0–100:**
  - `rules`: policy rules and the text/image provider;
  - `ai`: the AI review;
  - `photos`: copied photos;
  - `price`: odd prices.
- **No double counting.** Each hit counts in exactly one signal. The AI signal is the larger of its hits and the review's own score, so the same concern found both ways counts once.
- **Combining.** The signals combine like independent probabilities: `100 × (1 − Π(1 − weight × signal / 100))`. Each signal's weight is `MODERATION_WEIGHT_*` (0–2).
- **Levels:** LOW < 25 ≤ MEDIUM < 50 ≤ HIGH < 75 ≤ CRITICAL. The thresholds come from `MODERATION_RISK_*`.
- **Decision:**
  - `CRITICAL` always goes to `pending_review`, and alerts the admins.
  - `HIGH`, or a missing required AI review, is never `approved` automatically.
  - Rejections and admin decisions stay as they are.

Final decisions:

| Decision | Listing status |
|---|---|
| `AUTO_APPROVED` | `approved` |
| `PENDING_ADMIN_REVIEW` | `pending_review`, `flagged` |
| `CHANGES_REQUIRED` | `changes_requested` |
| `REJECTED` | `rejected` |
| `SUSPENDED` | `suspended` (new) |

`suspended` takes a live listing off the shop until an admin restores it. The seller can't edit it back to life.

## Admin guide: AI Product Moderation Center

**Account → Store admin → AI moderation center** (`/admin/moderation-center`).

- **Summary cards.** Total, queued, processing, completed and failed jobs; pending reviews; high and critical risk; auto-approved; rejected. Clicking a card filters the table.
- **Queue health:**
  - running workers, from their heartbeats;
  - jobs checked in the last hour, and the average time per check;
  - the oldest waiting job, and failures in the last 24 hours;
  - AI usage and cost;
  - the risk thresholds.
- **Filters:** job status, risk level, listing status, detected category, shop category, seller, product title, and date range.
- **Sorting:** newest, highest risk, critical first, oldest pending, failed first. The table refreshes itself while jobs are running.
- **Job detail.** Open a row to see:
  - the job's timeline and tries;
  - the unified risk and its breakdown;
  - the AI review (summary, findings, category fit, brand claim, prompt injection, tokens and cost);
  - the rule hits;
  - the listing's other checks.
- **Job actions:**
  - **Retry**: a failed or cancelled job;
  - **Cancel**: a queued or retrying job;
  - **Re-analyze**: a fresh AI review, skipping the reuse of earlier reviews. You can choose a priority.
- **Listing actions:** approve, reject, request changes, request evidence, false positive, suspend, add a note.

Every action asks for a reason and is written to the audit log: the moderation audit trail and the system audit log (`listing.reviewed`, `listing.reanalyzed`, `moderation_job.retried`, `moderation_job.cancelled`).

Admin alerts (`moderation_alert` notifications, each sent once per key):
- a critical listing;
- a job that failed for good;
- a backlog over `MODERATION_BACKLOG_ALERT`;
- a job waiting longer than `MODERATION_STUCK_MINUTES`;
- `MODERATION_AI_FAILURE_ALERT` AI failures in an hour.

## Seller guide

On the product's moderation panel, the seller sees:
- the check in progress ("Checking your listing…");
- the outcome, with the policy reasons and what to do next.

A **flagged**, **rejected** or **changes requested** listing can be **sent for another check** without editing, with an optional note, once every `MODERATION_RESUBMIT_COOLDOWN_MINUTES`:
- A listing an admin decided goes back to an admin.
- Other listings are checked again by the queue.

Sellers never see scores, the AI's findings, the prompt, rule ids or matched words.

## Running the worker

The queue lives in MongoDB on the listing's moderation record (`ListingModeration.job`), with `ModerationJob` as each job's history. **Redis is not needed.** The project already had this queue, and adding Redis/BullMQ would mean a second queue, a new piece of infrastructure, and keeping the two in step.

- **One process (default).** The API server works the queue in the background.
- **Separate worker (recommended in production):**
  - Set `LISTING_MODERATION_WORKER=off` on the API servers.
  - Run `npm run worker:moderation` (in `backend/`) as its own process (systemd, PM2, a container).
  - Several workers can run at once: claims are atomic, and a lock expires if a worker dies mid-job.
  - The worker logs its metrics every minute and shuts down gracefully on SIGINT/SIGTERM: it finishes the current job and stops claiming new ones.
- **Health.**
  - Each worker writes a heartbeat (`WorkerHeartbeat`, 1-day TTL).
  - `GET /api/v1/admin/moderation/queue/stats` reports the workers, and which ones beat in the last 2 minutes.
  - The moderation center shows "No worker running" when none is alive.

## API

Admin endpoints (base `/api/v1/admin/moderation`, admin login required):

| Method | Path | What |
|---|---|---|
| GET | `/jobs` | Jobs. Query: `status`, `riskLevel`, `moderationStatus`, `category`, `product`, `productCategory`, `seller`, `search`, `from`, `to` (Bangladesh days), `sort`, `page`, `limit`. |
| GET | `/jobs/:jobId` | One job: the job, its result, the listing's other jobs. |
| POST | `/jobs/:jobId/retry` | `{ reason, priority? }`: queues a failed or cancelled job again. |
| POST | `/jobs/:jobId/cancel` | `{ reason }`: cancels a queued or retrying job. |
| GET | `/queue/stats` | Counts, health, workers, AI usage, thresholds. |
| PATCH | `/listings/:productId/review` | `{ action, reason }`: `approve`, `reject`, `request_changes`, `request_evidence`, `false_positive`, `suspend`, `note`. |
| POST | `/listings/:productId/reanalyze` | `{ reason, priority? }`: a fresh check with a new AI review. |

Seller endpoints (base `/api/v1/seller/moderation`, seller login required):

| Method | Path | What |
|---|---|---|
| GET | `/overview` | The seller's listings by moderation status, and how many are being checked. |
| POST | `/listings/:productId/resubmit` | `{ note? }`: sends a listing for another check. |

`GET /listings/:productId` now includes `check`: the latest job's status, with no scores.

Errors: `MODERATION_JOB_NOT_FOUND` (404), `MODERATION_JOB_CONFLICT` (409: a check already running, or the job can't do that now), `MODERATION_RESUBMIT_NOT_ALLOWED` (409). Retry, re-analyze and resubmit are rate limited (`MODERATION_REQUEUE_RATE_LIMIT`).

## Data model

- **`ModerationJob`.** One check:
  - `jobId` (unique), `product`, `seller`, `rev`;
  - `moderationType` (create / update / resubmit / reanalyze / retry), `priority`, `status`;
  - `attemptsMade`, `maximumAttempts`, `startedAt`, `completedAt`, `nextRetryAt`, `lastError`;
  - the outcome (`riskScore`, `riskLevel`, `finalDecision`, `categories`, `aiState`, `result`);
  - `aiUsage` (tokens, cost, cached), `durationMs`, `worker`, `requestedBy`.

  Indexes: unique `jobId`; unique `product` where active; status and queue time; risk level.
- **`ModerationResult`.** One finished check:
  - `overallRiskScore`, `riskLevel`, `breakdown`, `finalDecision`, `status`;
  - `aiState`, `aiReview` (validated), `aiError`, `hits`, `categories`, `aiUsage`;
  - `contentHash`, used to reuse reviews;
  - the admin's review action.
- **`ListingModeration`** (existing) gains:
  - `riskScore`, `riskLevel`, `reviewHash`, `lastResult`;
  - on its job: `jobId`, `priority`, `review` and `fresh`.
- **`ModerationAuditLog`** (existing) gains the actions `job_retried`, `job_cancelled`, `job_failed`, `reanalyzed`, `suspend`, `evidence_requested`, `false_positive`, `note`.
- **`WorkerHeartbeat`.** One per worker process.

## Environment variables

All are optional. They are documented in `backend/.env.example` under "AI product moderation job queue":

- **The AI review:** `MODERATION_AI_PROVIDER`, `MODERATION_AI_MODEL`, `MODERATION_AI_EFFORT`, `MODERATION_AI_TIMEOUT_MS`, `MODERATION_AI_MAX_TOKENS`, `MODERATION_AI_MAX_RETRIES`, `MODERATION_AI_IMAGES`, `MODERATION_AI_REQUIRED`, `MODERATION_AI_FALLBACKS`.
- **Cost and reuse:** `MODERATION_AI_INPUT_COST_PER_MTOK`, `MODERATION_AI_OUTPUT_COST_PER_MTOK`, `MODERATION_AI_CACHE_DAYS`.
- **Risk:** `MODERATION_RISK_MEDIUM`, `MODERATION_RISK_HIGH`, `MODERATION_RISK_CRITICAL`, and the weights `MODERATION_WEIGHT_RULES`, `MODERATION_WEIGHT_AI`, `MODERATION_WEIGHT_PHOTOS`, `MODERATION_WEIGHT_PRICE`.
- **Queue and alerts:** `MODERATION_JOB_MAX_ATTEMPTS`, `MODERATION_BACKLOG_ALERT`, `MODERATION_STUCK_MINUTES`, `MODERATION_AI_FAILURE_ALERT`, `MODERATION_MONITOR_MS`.
- **Sellers and rate limits:** `MODERATION_RESUBMIT_COOLDOWN_MINUTES`, `MODERATION_REQUEUE_RATE_LIMIT`.
- **The worker (existing):** `LISTING_MODERATION_WORKER=off` stops the API server from working the queue.

## Tests

`backend/test/moderationJobs.test.ts` (run with `npm test`) uses an in-memory MongoDB and a **stand-in AI reviewer**. It never makes a real or paid AI call. It covers:
- risk levels, combining and the never-auto-approve rules;
- the Claude provider with a fake SDK call: validation, refusals, invalid answers, and the seller's text kept inside `<listing>`;
- a job's life from queued to completed;
- a critical finding, which goes to review and alerts the admins;
- timeouts retried, then sent to an admin;
- reviews reused for identical content;
- admin-only access, filters, detail and stats;
- re-analyze, the conflict on a second request, and cancel;
- suspend, with its reason and audit entry;
- a seller resubmitting, the cooldown, and that sellers never see the AI review.

## Limitations

- The "We're checking your listing" notice goes out for new and resubmitted listings only. It isn't sent for every edit, so sellers aren't flooded with notices.
- The cost shown is an estimate from the configured per-token prices. The Anthropic Console has the actual bill.
- Retried and cancelled jobs keep their history. Old jobs aren't deleted automatically.
