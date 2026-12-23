# Listing moderation

Sellers' product listings are checked automatically for **spam**, **abuse**, **banned items**,
**restricted items** and **misleading, fraudulent, duplicate or manipulated** listings before they go
live. A clean listing is published straight away. A risky one is held: it is flagged, sent to an
administrator, or rejected. Admins work the queue and tune the policy at
**`/admin/listing-moderation`** (Store admin → Listing moderation). Sellers see where each listing
stands on its edit page and on **My products**.

- [How it works](#how-it-works)
- [Architecture and files](#architecture-and-files)
- [Spam detection](#spam-detection)
- [Abuse detection](#abuse-detection)
- [Banned and restricted items](#banned-and-restricted-items)
- [Misleading, fraud, duplicates, manipulation](#misleading-fraud-duplicates-manipulation)
- [The AI provider (optional)](#the-ai-provider-optional)
- [Decisions and severity](#decisions-and-severity)
- [Configuring the policy](#configuring-the-policy)
- [Admin guide](#admin-guide)
- [Seller guide](#seller-guide)
- [Notifications](#notifications)
- [Analytics](#analytics)
- [Data model](#data-model)
- [API](#api)
- [Background checks](#background-checks)
- [Security](#security)
- [Environment variables](#environment-variables)
- [Tests](#tests)
- [Limitations](#limitations)

## How it works

```
seller saves a listing (POST /products, PUT|PATCH /products/:id)
  │  only sellers' listings; admin products and admin edits are never checked
  │  edits: only when title, brand, category, SKU, descriptions, highlights, tags, prices or photos change
  ▼
rules engine (synchronous, a few ms)  ── keywords, patterns, built-in checks, context
  │
  ├─ reject rule matched ──────────────▶ REJECTED        hidden, seller notified
  ├─ review rule matched ──────────────▶ PENDING_REVIEW  hidden, seller notified
  ├─ flag rule / risk score > threshold ▶ FLAGGED         hidden, seller notified
  └─ nothing serious ──┬─ no AI provider ─▶ APPROVED     published
                       └─ AI provider on ─▶ CHECKING     hidden for a few seconds
                                               │ background worker asks the provider
                                               ▼
                                    rules + AI findings ─▶ APPROVED / FLAGGED / PENDING_REVIEW
                                    provider down after retries ─▶ rules alone; anything medium+ ─▶ PENDING_REVIEW
```

The product is saved together with its status (`Product.moderation.status`), so a listing that should
be held is never visible, even for a moment. Admins then **approve**, **reject** (reason required),
**request changes** (reason required) or **escalate**. Each decision is audited and the seller is told.
When the seller edits a held listing, it is checked again automatically.

Statuses: `approved`, `checking`, `flagged`, `pending_review`, `changes_requested`, `rejected`.
Only `approved` listings, and products from before moderation that have no status, appear in the shop.

## AI review and the job queue

Background checks run as **moderation jobs**, with an optional **AI product review** (Claude) and a unified risk
score (0–100) across rules, AI, copied photos and prices. HIGH and CRITICAL risk is never approved automatically. A
new `suspended` status takes a live listing off the shop. Admins work the queue in the **AI Product Moderation
Center** (`/admin/moderation-center`); sellers can send a flagged or rejected listing for another check. See
[AI_MODERATION_QUEUE.md](AI_MODERATION_QUEUE.md), which also covers running the worker on its own
(`npm run worker:moderation`).

## Architecture and files

The project's MVC layout: models, controllers, routes and views, plus a service layer for the engine.

| Layer | Files |
| --- | --- |
| Shared types | `shared/src/listingModeration.ts`, the `ModerationCode` errors in `shared/src/error.ts`, notification types in `shared/src/notification.ts`, `moderation` on `SellerProduct` / `SaveProductResponse` in `shared/src/product.ts` |
| Config | `backend/src/config/listingModeration.ts` |
| Models | `models/ListingModeration.ts` (one report per product), `models/ModerationRule.ts` (the policy), `models/ModerationAuditLog.ts` (every decision); `Product.moderation` and the `LIVE` / `LISTED` / `ORDERABLE` filters in `models/Product.js` |
| Engine | `services/listingModeration/normalize.ts` (text normalisation, matching), `engine.ts` (pure rule evaluation and decision), `defaultRules.ts` (the built-in policy), `rules.ts` (seeding, cache, pattern safety), `context.ts` (duplicates, copied text, price medians), `provider.ts` (OpenAI moderation) |
| Service | `services/listingModeration/listing-moderation.service.ts` (moderation on save, reports, notifications), `worker.ts` (background checks), `reviews.ts` (queue, review, decisions, analytics, audit, seller views) |
| Controllers | `controllers/listingModerationController.ts`; hooks in `productController.ts` (create / update) and `sellerController.ts` (seller product lists) |
| Routes | `routes/adminModerationRoutes.ts` → `/api/v1/admin/moderation`, `routes/sellerModerationRoutes.ts` → `/api/v1/seller/moderation`, `PATCH /products/:id` in `routes/productRoutes.js` |
| Validation | `validators/listingModerationValidator.ts` (Zod) |
| Views | `views/notifications/index.ts` (`listingNotice`), email actions in `views/emails/noticeEmails.ts` |
| Frontend | `pages/admin/AdminListingModerationPage.tsx`; `components/moderation/*` (overview, queue, listing review, rules, rule form, audit log, badges); `components/seller/ModerationStatusPanel.tsx`, `ModerationAttention.tsx`; `api/moderationApi.ts`; `styles/moderation.css` |
| Tests | `backend/test/listingModeration.test.ts` |

## Spam detection

| Rule | What it catches | Default |
| --- | --- | --- |
| `SPAM-STUFFING` | A word 3+ times in the title, titles made mostly of repeats, one word filling the description | flag |
| `SPAM-FORMATTING` | ALL CAPS, emoji runs, `!!!!`, symbol walls | warn only |
| `SPAM-PROMO` | "buy now", "100% guaranteed", "limited offer" and similar sales phrases, in English and Bangla | flag |
| `SPAM-REPEAT` | The same sentence repeated in the description | flag |
| `SPAM-SHORTENER` | bit.ly, tinyurl and other link shorteners | review |
| `SPAM-LINKS` | Links to outside sites. **Trusted domains** are the rule's exceptions list | flag |
| `SPAM-CONTACT` | Phone numbers (BD and international) and email addresses, which move buyers off ShopSphere | flag |

Example: `BEST BEST BEST CHEAP PHONE BUY NOW BEST OFFER` → `SPAM-STUFFING` and `SPAM-PROMO` → **flagged**.

## Abuse detection

Abuse is checked in layers:

1. **Normalisation** (`normalize.ts`): Unicode NFKC, invisible characters removed, Bangla digits turned
   into ASCII, lowercase. Then *folding*: spaced-out letters (`f u c k`), dotted ones (`f.u.c.k`),
   leetspeak (`c0caine`; model numbers such as `S23` are left alone) and stretched letters (`fuuuck`).
2. **Keywords** with Unicode-aware word boundaries. English and Banglish keywords match whole words, a
   trailing `*` matches word starts, and Bangla keywords also match inflected forms.
3. **Patterns** for threats and hate, in English, Banglish and Bangla
   (e.g. `you will die`, `mere felbo`, `মেরে ফেলব`).
4. **The AI provider** (optional), for what keywords can't see.

| Rule | Default |
| --- | --- |
| `ABUSE-PROFANITY`: profanity in English, Banglish and Bangla | flag |
| `ABUSE-HATE`: hate speech against groups | review |
| `ABUSE-THREAT`: threats and harassment | review |
| `ABUSE-SEXUAL`: sexually explicit content | review |

## Banned and restricted items

**Banned** items (`BAN-DRUGS`, `BAN-WEAPONS`, `BAN-EXPLOSIVES`, `BAN-WILDLIFE`, `BAN-DOCUMENTS`) are
critical, protected, and rejected automatically, but only when the match is certain. **Counterfeit**
(`BAN-COUNTERFEIT`) and **stolen goods** (`BAN-STOLEN`) go to review.

**Restricted** items can be sold with verification: prescription medicine (`RESTR-MEDICINE`),
alcohol (`RESTR-ALCOHOL`), hazardous materials (`RESTR-HAZMAT`), defence equipment
(`RESTR-DEFENCE`). These listings wait for an admin. The seller sees the requirements: shop
verification, the documents needed (e.g. *Drug licence (DGDA)*), and admin approval.

**False-positive prevention.** A rule that would reject sends the listing to **review** instead when:

- the product is in one of the rule's *discussion categories* (books, toys, movies, education, costumes…),
  e.g. *Cocaine Nights (novel)*;
- the title reads as being about the subject (book, novel, guide, history, documentary, poster, DVD, বই…);
- the word appears only in the description or highlights, not in the title, tags, brand or category;
- the match's confidence is below the rule's threshold.

**Exceptions** cancel a match outright when they appear within 40 characters of it, e.g. *toy pistol*,
*water gun*, *glue gun*, *drug test kit*, *bullet journal*. Banned, restricted and fraud findings are
never softened below *flag*: a person always sees them.

## Misleading, fraud, duplicates, manipulation

| Rule | What it catches | Default |
| --- | --- | --- |
| `FRAUD-PHISHING` | Login / verify-account / OTP bait, IP-address links, look-alike brand domains | review |
| `FRAUD-PAYMENT` | Payment outside ShopSphere (bKash / Nagad numbers, "advance payment", crypto) | review |
| `FRAUD-OFFPLATFORM` | "WhatsApp me", "order on Facebook" | review |
| `FRAUD-PRICE` | A price under 15 % of the category's median (needs 10+ listed products in the category) | flag |
| `MANIP-DISCOUNT` | A "regular price" making the discount 80 % or more | flag |
| `MISL-CLAIMS` | "Original 100%", "cures", "FDA approved" and other unverifiable claims | flag |
| `DUP-SELLER` | The seller's own listing that is 85 %+ alike (title, description, brand, SKU) in the same category | flag |
| `DUP-COPIED` | A long description copied word for word from another seller | warn only |
| `IMG-COPIED` | A photo that looks like another seller's (or the store's) product photo, by image hashes | review |
| `IMG-OWN-DUP` | A photo identical to one of the seller's own other listings | flag |
| `PRICE-RISK-HIGH` | A price far from what similar products cost, or an extreme price change (risk 70+) | review |
| `PRICE-RISK-MEDIUM` | A somewhat unusual price (risk 50–69); published with a warning when the seller explains it | flag |

The price rules are explained in [PRICE_ANOMALY.md](PRICE_ANOMALY.md); while odd-price detection is on,
`FRAUD-PRICE` leaves prices to them. The two photo rules are explained in [COPIED_PHOTOS.md](COPIED_PHOTOS.md): how photos are hashed, how
similar counts as a match, and the **Copied photos** and **Photo index** tabs.

## The AI provider (optional)

With `LISTING_MODERATION_PROVIDER=openai` and `OPENAI_API_KEY` set, the text (and, with
`LISTING_MODERATION_IMAGE_CHECK_ENABLED=true`, up to 4 photos) is sent to OpenAI's moderation endpoint
(`omni-moderation-latest`) by the background worker, never while the seller waits. Its category scores
become findings for `AI-TEXT` / `AI-IMAGE` once a score passes the rule's threshold (0.7). Each score
maps to abuse or banned (illicit) with a severity.

- The AI **never rejects** a listing on its own: its findings send the listing to review.
- Unchanged text or photos are **never sent again**: the answers are kept with hashes of what was read.
- Local photos are read from disk and their type is checked from the bytes; only https links are sent otherwise.
- If the provider fails, the worker retries with backoff (5 s, 10 s, 20 s…). After the last retry the
  rules decide alone: a listing with any finding of medium severity or more goes to **review**, and only
  a listing with nothing found is published. A `provider_failed` entry is written to the audit log.

## Decisions and severity

Every finding carries **rule id, name, category, severity, confidence (0-1), reason, recommended action,
applied action, field, evidence and source** (rules / AI text / AI image).

Severity weights: low 5, medium 15, high 35, critical 60. The **risk score** is the sum of
weight × confidence, capped at 100.

| Outcome | When |
| --- | --- |
| `rejected` | A rule applied *reject* (only critical rules may reject, and only with certain matches) |
| `pending_review` | A rule applied *review* |
| `flagged` | A rule applied *flag*, or the risk score is above `LISTING_MODERATION_AUTO_APPROVE_THRESHOLD` (40) |
| `approved` | Nothing above, or only *warn only* findings |

With `LISTING_MODERATION_MANUAL_REVIEW_ENABLED=false`, *flagged* listings are published (there is no one
to review them). *Review* and *reject* still apply. Uncertain cases are never rejected automatically:
a match below the rule's threshold is softened one step (reject → review, review → flag).

## Configuring the policy

The policy lives in MongoDB (`moderationrules`) and is edited at **Admin → Listing moderation → Rules**.
On first use the built-in rules are seeded. A later release updates a built-in rule only if no admin
has changed it.

- **Turn a rule on or off** with the switch. *Protected* rules (the core banned-items, threat and fraud
  rules) ask for a reason, which is kept in the audit log.
- **Edit a rule**: severity, action, threshold, keywords, exceptions or trusted domains, discussion
  categories, the categories it applies to, the policy reference and the message to the seller. Weakening
  a protected rule (turning it off, lowering severity or action, raising the threshold, removing keywords)
  needs a reason. Built-in rules keep their detection method.
- **Add a rule** with *New rule*: keyword rules (one phrase per line; `*` for word starts) or pattern rules
  (case-insensitive regular expressions, at most 300 characters; nested repetition such as `(a+)+` and
  back-references are refused so a pattern can't freeze the server). Only *critical* rules may reject.
  Ids are generated (`CUSTOM-001`) unless you choose one.
- **Restricted items**: tick *Restricted item* and list the documents needed; sellers see them.
- **Delete** a custom rule: it is archived instead if it has decided listings, so their history still
  points to it. Built-in rules can't be deleted; turn them off.
- **Test a listing** at the top of the Rules tab: type a title and description to see the decision and
  each finding. Nothing is saved.

Changes apply to listings saved from then on (within 30 seconds on other server instances).
Listings decided earlier keep their status.

The *Overturned* column shows how often moderators approved listings a rule held. A high share means
the rule needs exceptions or a higher threshold.

## Admin guide

**Review queue** (the default tab) lists listings that need attention: being checked, flagged, or
pending review. Filters: needs attention, all, pending review, flagged, rejected, awaiting seller, spam,
abuse, banned items, high and critical severity. You can search by title, SKU or brand. Each row shows
the photo, title, seller, category, status, violation categories, severity and date.

Open a listing to see:

- every finding with its evidence, confidence, field and why it was softened, plus the *warn only* ones;
- the photos, prices, descriptions and tags;
- the seller (shop, status, how many of their listings were approved or rejected);
- the full history.

Decisions:

| Button | Result |
| --- | --- |
| **Approve** | Published; the seller is told. Approving a listing the system held counts as a false positive. |
| **Reject** | Hidden; a reason for the seller is required (5+ characters). |
| **Request changes** | Hidden until the seller edits it; the reason is shown to the seller. |
| **Escalate** | Stays in review with an internal note (not shown to the seller). |

If the listing changed or someone else decided it a moment earlier, you are asked to reload. Products
from before moderation (no status) can also be decided through the API (`GET /listings/:productId`
previews the rules for them; a decision creates their report).

**Overview** shows the statistics for 7, 30 or 90 days. **Audit log** lists every automatic decision,
moderator decision, resubmission, provider failure and rule change.

## Seller guide

After saving, the seller sees the result:

| Status | Message |
| --- | --- |
| Approved | Your product listing has been approved. |
| Waiting | Your product is waiting for administrator review. |
| Flagged | Your product needs attention. Please review the moderation feedback. |
| Rejected | Your product listing was rejected. |
| Changes requested | An administrator asked for changes to your product. Edit it to submit it again. |
| Checking | Your product is being checked. This usually takes a few seconds. |

On the product's **edit page** a panel shows the status, what happens next, and the moderator's note.
It lists each problem as a policy area and a plain message (never the internal rule or the matched
words), the requirements for restricted items, and the review history. **My products** shows a review
badge in the Status column and a box listing the products that need the seller's action.

To resubmit, the seller edits the listing and saves. It is checked again automatically.

## Notifications

Sent through the existing notification system (in-app and email), each one once per listing version and
status:

| Type | When | Preference |
| --- | --- | --- |
| `listing_in_review` | The listing was flagged or entered review | Seller → product updates |
| `listing_approved` | Approved after it was held (a plain approval isn't news) | Seller → product updates |
| `listing_changes_requested` | An admin asked for changes | always sent |
| `listing_rejected` | Rejected automatically or by an admin | always sent |

## Analytics

`GET /admin/moderation/analytics?days=30` (Overview tab), computed from the audit log and the reports
(Asia/Dhaka days):

- listings analysed, approved, flagged, pending, rejected; spam, abuse and banned counts;
- daily volume by outcome;
- approval, rejection, flag, spam, abuse, banned and manual-review rates;
- average processing time;
- false positives and the false-positive rate (held listings a moderator approved, out of held listings
  a moderator decided);
- automatic vs moderator decisions, the moderator decision split, categories and top rules.

## Data model

**`Product.moderation`** `{ status, rev, checkedAt }`: the status the shop filters on, plus a revision
for each checked version. It is never sent with the product's JSON, and the request validators refuse
it (strict schemas). Partial index on `moderation.status`.

**`ListingModeration`** (one per product): status, score, categories, severity, `hits[]`, seller
reasons, provider and provider state, `requiresManualReview`, `decidedBy` (system / admin),
`autoStatus`, `falsePositive`, reviewer, feedback, `rev`, text / description / image hashes,
`aiChecked`, `wasApproved`, `firstCheck`, processing time, and the background job
`{ due, text, images, attempts, retryAt, lockedUntil, lockToken, lastError }`.
Indexes: product (unique), status + submittedAt, seller + status, categories, due jobs (partial),
description hash (partial).

**`ModerationRule`**: ruleId (unique), name, category, description, severity, detection type, analyzer,
keywords, patterns, exceptions, productTypes, contextCategories, fields, threshold, action, enabled,
system, protected, archived, policyReference, sellerMessage, requirements, createdBy, updatedBy.

**`ModerationAuditLog`**: product, seller, actor and role, action (`auto_decision`, `approve`, `reject`,
`request_changes`, `escalate`, `resubmit`, `provider_failed`, `rule_created`, `rule_updated`,
`rule_deleted`), previous and new status, reason (internal), seller reason, rule ids, categories,
processing time, time. Indexes: product + time, time, action + time, role + time. Admin decisions and
rule changes are also written to the general audit log (`listing.*`, `moderation_rule.*`).

## API

All endpoints are validated with Zod, need sign-in, check the role, are rate limited, and paginate lists.
The full list with parameters is in [API_ENDPOINTS.md](API_ENDPOINTS.md).

**Admin**: `/api/v1/admin/moderation`

| Method | Path | |
| --- | --- | --- |
| GET | `/rules` | Rules with 90-day stats (`category`, `search`, `includeArchived`) |
| POST | `/rules` | Create a rule |
| POST | `/rules/preview` | Test a listing against the rules (nothing saved) |
| PATCH | `/rules/:id` | Edit; `changeReason` required to weaken a protected rule |
| DELETE | `/rules/:id` | Delete, or archive a used rule; built-in rules: `409` |
| GET | `/queue` | `status` (attention, all or a status), `category`, `severity`, `search`, `page`, `limit` |
| GET | `/listings/:productId` | Findings, product, seller, history |
| POST | `/listings/:productId/approve` | `{ reason? }` |
| POST | `/listings/:productId/reject` | `{ reason }` |
| POST | `/listings/:productId/request-changes` | `{ reason }` |
| POST | `/listings/:productId/escalate` | `{ reason }` |
| GET | `/analytics` | `days` 1-365 |
| GET | `/audit-logs` | `productId`, `action`, `actorRole`, `page`, `limit` |

**Seller**: `/api/v1/seller/moderation`

| Method | Path | |
| --- | --- | --- |
| GET | `/listings` | The seller's moderated listings; `status` = all, attention (needs the seller), or a status |
| GET | `/listings/:productId` | Status, reasons, requirements and history; `404` for other sellers' products |

Error codes: `MODERATION_RULE_NOT_FOUND`, `MODERATION_RULE_PROTECTED`, `MODERATION_RULE_EXISTS`,
`MODERATION_LISTING_NOT_FOUND`, `MODERATION_STATE_CHANGED`, `MODERATION_INVALID_PATTERN`.

## Background checks

There is no Redis or BullMQ in this project, so the queue is the `job` field of `ListingModeration`
in MongoDB, worked by `worker.ts` in every server instance:

- **No duplicates:** one job per product; a newer edit replaces it (new `rev`), and the old check's
  result is dropped.
- **Safe across instances:** a listing is claimed atomically with a lock token and a lock time; a crashed
  worker's listing is picked up again when the lock expires.
- **Idempotent:** results are written only for the revision that was checked, and notifications are keyed
  by listing, revision and status.
- **Retries** with exponential backoff, up to `LISTING_MODERATION_MAX_RETRIES`.
- **Graceful shutdown:** `server.js` stops the worker and waits for the check in progress.
- `LISTING_MODERATION_WORKER=off` runs no worker in that process.

## Security

- The status is decided by the server only. Clients can't send `moderation` (strict validators), and the
  product JSON never contains it.
- A provider failure never publishes a risky listing, and the AI never rejects alone.
- Approved and legacy listings stay on sale; cart, checkout, orders and payments are unchanged (they use
  `ORDERABLE`, which now also excludes held listings, so a held product can't be bought).
- Sellers never see rule ids, matched words, evidence, internal notes, escalations or provider failures.
- Provider errors, keys and stack traces are never shown to sellers or shoppers; the OpenAI key stays on
  the server.
- Custom patterns are checked for catastrophic backtracking before they are saved.

## Environment variables

| Variable | Default | |
| --- | --- | --- |
| `LISTING_MODERATION_ENABLED` | `true` | `false`: publish without checks |
| `LISTING_MODERATION_PROVIDER` | `none` | `openai` to add the AI provider (needs `OPENAI_API_KEY`) |
| `LISTING_MODERATION_MODEL` | `omni-moderation-latest` | |
| `LISTING_MODERATION_TIMEOUT_MS` | `8000` | Provider timeout |
| `LISTING_MODERATION_MAX_RETRIES` | `3` | Provider tries before the rules decide alone |
| `LISTING_MODERATION_AUTO_APPROVE_THRESHOLD` | `40` | Risk score above which a listing is flagged |
| `LISTING_MODERATION_MANUAL_REVIEW_ENABLED` | `true` | `false`: flagged listings are published |
| `LISTING_MODERATION_IMAGE_CHECK_ENABLED` | `false` | Send photos to the provider |
| `LISTING_MODERATION_MAX_IMAGES` | `4` | Photos per check |
| `LISTING_MODERATION_MAX_IMAGE_BYTES` | `4194304` | Largest local photo read |
| `LISTING_MODERATION_DUPLICATE_SIMILARITY` | `0.85` | Duplicate threshold |
| `LISTING_MODERATION_POLL_MS` | `5000` | Worker poll |
| `LISTING_MODERATION_LOCK_MS` | `60000` | Lock per listing |
| `LISTING_MODERATION_WORKER_BATCH` | `5` | Listings per round |
| `LISTING_MODERATION_WORKER` | `on` | `off`: no worker in this process |
| `LISTING_MODERATION_RATE_LIMIT` | `300` | Admin writes per IP per 15 min |
| `LISTING_MODERATION_SELLER_RATE_LIMIT` | `300` | Seller reads per IP per 15 min |

## Tests

```
cd backend
npm test
```

`test/listingModeration.test.ts` runs against an in-memory MongoDB with a stand-in AI provider (OpenAI
is never called) and the worker driven by hand. It covers:

- **Detection:** spam, keyword stuffing, duplicates, suspicious links (trusted domains), abuse, Bangla,
  banned items (auto-reject), restricted items with requirements, and false positives (book, toy,
  description-only mention).
- **Provider:** image provider failure, transient retries, a low-risk listing published after a failure,
  a risky one never published, AI findings going to review, unchanged photos not re-sent.
- **Workflow:** auto-approve; manual review (request changes → resubmit → approve, reject with a required
  reason, approve with false-positive marking); re-moderation on edit (stock-only edits skipped).
- **Access and visibility:** seller and admin authorisation, client-sent status refused, held listings
  hidden from the shop and product pages, legacy products visible.
- **Records:** audit logging and notification de-duplication.
- **Rules API:** protected rules (no deletion, a reason to weaken), unsafe patterns refused, custom rules
  applied and archived, the rule tester.

## Limitations

- The rules are keyword, pattern and heuristic based. They catch common cases in English, Banglish and
  Bangla, not every spelling or new slang; the AI provider and the review queue cover the rest. Tune
  exceptions and thresholds with the *Overturned* column.
- Bangla matching is by keyword stems; Bangla has no reliable word boundaries, so very short Bangla
  keywords can over-match (keep them 3+ letters or use phrases).
- Image moderation needs the AI provider; without it, photos are not checked (only their links).
- Price anomaly needs 10+ listed products in the category; duplicates are checked against the seller's
  own listings in the same category only.
- Semantic / hybrid search hides held listings when results are loaded; the vector index itself still holds
  them, so a page of search results can occasionally be slightly shorter than requested.
- Admin-created products and admin edits are not moderated (admins are the reviewers).
- Changing a rule doesn't re-check listings already decided; they are checked again on their next edit.
