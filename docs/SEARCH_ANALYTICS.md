# Smart search: fallback, feedback and analytics

Smart search ([SEMANTIC_SEARCH.md](SEMANTIC_SEARCH.md)) finds products by meaning with OpenAI embeddings and Atlas
Vector Search. This page covers what happens when that can't work, how shoppers rate their results, and the admin
dashboard that shows how search performs.
To measure result quality against known right answers, and to compare strategies and catch regressions, see
[ASSISTANT_EVALUATION.md](ASSISTANT_EVALUATION.md).

## 1. Keyword fallback

A search **never fails because of OpenAI or the vector index**. When meaning was asked for (`mode=hybrid`, the
default, or `mode=semantic`) and can't be used, the search answers with keyword results and says why.

| Reason (`search.semantic.reason`) | When |
|---|---|
| `disabled` | `SEMANTIC_SEARCH_ENABLED=false` |
| `not_configured` | no `OPENAI_API_KEY` |
| `not_atlas` | the database has no Atlas Vector Search |
| `index_missing` | the vector index isn't there or isn't ready |
| `circuit_open` | the embedding service failed repeatedly, so it isn't being called for now (section 2) |
| `timeout` | the embedding (`SEARCH_EMBEDDING_TIMEOUT_MS`), the vector search (`SEARCH_VECTOR_TIMEOUT_MS`) or both together (`SEARCH_SEMANTIC_DEADLINE_MS`) took too long |
| `rate_limited` | OpenAI answered 429 |
| `busy` | the server's own budget of new query embeddings per minute is used up (`SEMANTIC_QUERY_EMBEDS_PER_MINUTE`) |
| `provider_unavailable` | OpenAI couldn't be reached, or answered 5xx |
| `vector_search_failed` | Atlas `$vectorSearch` failed |
| `embedding_failed` | anything else from the embedding service (a refused key, an unusable answer) |

**An empty semantic result is not a fallback.** Nothing failed, so `fallbackUsed` stays `false`. With `mode=semantic`,
`SEARCH_EMPTY_SEMANTIC_FALLBACK=keyword` (the default) shows keyword results in that case and marks them
`search.emptySemanticFallback: true`. Set it to `none` to show an empty list instead. `mode=hybrid` always includes
the keyword results.

Every answer has the same fields, whatever happened:

```json
{
  "success": true,
  "searchId": "4b0c…",            // first page only; null when analytics are off
  "searchMode": "keyword",        // what was really used: hybrid | semantic | keyword
  "fallbackUsed": true,
  "fallbackReason": "Smart search took too long, so these are regular keyword results.",
  "message": "Smart search took too long, so these are regular keyword results.",
  "results": [ … ], "total": 12, "page": 1, "limit": 12, "pages": 1,
  "search": { "requestedMode": "hybrid", "mode": "keyword", "semantic": { "used": false, "reason": "timeout" }, … }
}
```

`fallbackReason` and `message` are written for shoppers. Provider errors, keys and stack traces never appear in a
response; they go to the server log only.

**Timeouts.** The query embedding uses its own short timeout and, by default, no retries
(`SEARCH_EMBEDDING_MAX_RETRIES=0`): falling back to keywords is faster than retrying while a shopper waits. The
background embedding of products keeps the longer `OPENAI_EMBEDDING_TIMEOUT_MS` and retries 429 and 5xx with
exponential backoff and jitter (it honours `Retry-After`). It never retries a 400, 401 or 403. The whole meaning half
runs under an `AbortController` deadline. If the visitor leaves, the request is cancelled too.

## 2. Circuit breaker

`backend/src/services/semanticSearch/circuitBreaker.ts` guards every call to the embedding service (searches and the
background worker share it):

- **CLOSED**: calls go through. `SEARCH_CIRCUIT_BREAKER_THRESHOLD` failures in a row open the circuit.
- **OPEN**: for `SEARCH_CIRCUIT_BREAKER_RESET_MS`, calls fail at once (`circuit_open`) and searches use keywords
  without waiting. The worker pauses and doesn't count failed attempts against products.
- **HALF_OPEN**: up to `SEARCH_CIRCUIT_BREAKER_HALF_OPEN_REQUESTS` test calls. One success closes the circuit; one
  failure opens it again.

Timeouts, 429, 5xx, network errors, unusable answers and a refused key count as failures. A refused input (400) and a
search the shopper cancelled don't.

**Limitation.** The breaker lives in memory, so each server instance has its own. With several instances, each one
finds out about an outage on its own, after its own threshold of failures. The cost is a few extra calls to an
unhealthy provider. A shared breaker would need shared state (Redis), which this project doesn't have. The
dashboard's circuit card shows the breaker of whichever server answered.

## 3. Feedback: "Was this search helpful?"

Below the Smart search results (first page, also when nothing was found) shoppers see an inline Yes / No. It never
appears as a popup. One tap sends the rating. A reason and a comment (up to 500 characters) are optional. The answer
can be changed, and it is remembered for the browser tab.

`POST /api/v1/search/feedback`. Guests and signed-in shoppers can both use it. It needs the `X-Requested-With:
XMLHttpRequest` header (CSRF) and allows `SEARCH_FEEDBACK_RATE_LIMIT` (30) requests per IP per 15 minutes.

```json
{ "searchId": "4b0c…", "rating": "negative", "reason": "not_found", "comment": "Wanted red ones" }
```

- Reasons for `positive`: `relevant`, `found_it`, `other`. Reasons for `negative`: `not_relevant`, `not_found`,
  `too_many_unrelated`, `inaccurate`, `other`.
- One answer per search. Sending again updates it: `201 { updated: false }` the first time, then
  `200 { updated: true }`. A unique index on `searchId` prevents duplicates, including two submissions at the same
  moment.
- A search made while signed in accepts feedback only from that account. Anyone else, including a guest, gets
  `404 SEARCH_NOT_FOUND`, the same answer as for an unknown id. A guest search is protected by its random id, which
  only the searcher ever receives.
- Feedback is accepted for `SEARCH_FEEDBACK_WINDOW_HOURS` (7 days) after the search.
- The comment is stored as plain text: HTML removed, email addresses and phone numbers replaced, whitespace
  collapsed.

## 4. Search events

Each Smart search (first page) writes one `semanticsearchevents` document: `searchId`, requested and used mode,
`semanticUsed`, `fallbackUsed`, `fallbackReason`, `errorStage` (readiness / embedding / vector), result count, total
response time, the embedding, vector and keyword latencies, whether the ranking or the embedding came from a cache, and
the feedback rating (copied there so the dashboard needs no join).

- **Never slows a search.** Events are buffered in memory and written with `insertMany` every
  `SEARCH_ANALYTICS_FLUSH_MS`. If the database fails, they are kept and retried with growing pauses. At most
  `SEARCH_ANALYTICS_MAX_BUFFER` events wait; beyond that the oldest are dropped. On shutdown, waiting events are written
  before the database closes. If the process crashes, the last few seconds of events are lost, which is acceptable for
  trend analytics.
- **Privacy.** The query text is kept only with the visitor's analytics consent (`X-Analytics-Consent: granted`), and
  never when it looks like personal details (an email, phone number or link). No IP address, user agent, name or
  email is stored. A signed-in searcher is stored only as a keyed hash, used to count distinct accounts and to check
  feedback ownership.
- **Retention.** Events and feedback are deleted after `SEARCH_ANALYTICS_RETENTION_DAYS` (90) by a TTL index.
- `SEARCH_ANALYTICS_ENABLED=false` turns all of this off: no events, `searchId: null`, and no feedback widget.
  Searching works exactly the same.

## 5. Admin dashboard

**Account → Store admin → Search analytics** (`/admin/search-analytics`). Admins only.

- **Period**: 24 hours (hourly buckets), 7 / 30 / 90 days, or a custom range of up to 366 days (daily buckets, Bangladesh
  time).
- **10 figures**: total searches, semantic searches, fallback searches, fallback rate, zero-result rate, average
  response time, average semantic latency (embedding + vector), satisfaction, feedback rate, and unique queries (plus
  signed-in shoppers).
- **6 charts**: searches over time (semantic / fallback / keyword mode), fallback rate, response time, feedback over
  time, how searches were answered, and why searches fell back (with the circuit breaker's state). Each chart has a
  table view.
- **Popular queries**, **failed searches** (tabs: no results, negative feedback, fell back, slow ≥ `SEARCH_SLOW_MS`)
  and **shopper feedback** (reasons, comments, filter by rating), all paginated. Searches whose text wasn't kept are
  counted in the figures and noted under the lists, but they can't be listed.

All numbers come from the stored events and feedback; there is no sample data. Formulas, over the period's searches:

| Figure | Formula |
|---|---|
| Semantic rate | searches that used meaning ÷ searches |
| Fallback rate | searches that fell back ÷ searches |
| Zero-result rate | searches with no results ÷ searches |
| Satisfaction | positive feedback ÷ **feedback submitted** (not ÷ searches) |
| Feedback rate | searches with feedback ÷ searches |
| Averages | over the searches that have that figure (a cached ranking has no embedding time) |

A rate with nothing to divide by is `null` and shows as "—", never 0 %.

| Method | Path (admin) | Query |
|---|---|---|
| GET | `/api/v1/admin/search-analytics/overview` | `range`, `from`, `to` |
| GET | `/api/v1/admin/search-analytics/trends` | `range`, `from`, `to` |
| GET | `/api/v1/admin/search-analytics/popular-queries` | + `page`, `limit` |
| GET | `/api/v1/admin/search-analytics/failed-searches` | + `kind=zero_results\|negative_feedback\|fallback\|slow`, `page`, `limit` |
| GET | `/api/v1/admin/search-analytics/feedback` | + `rating`, `page`, `limit` |
| GET | `/api/v1/admin/search-analytics/fallback-stats` | `range`, `from`, `to` |

`range` is `24h`, `7d` (default), `30d`, `90d` or `custom`. A `custom` range needs both `from` and `to`
(YYYY-MM-DD).

## 6. Settings

Every setting has a working default; all are listed in `backend/.env.example`.

| Variable | Default | |
|---|---|---|
| `SEARCH_EMBEDDING_TIMEOUT_MS` | 3000 | query embedding timeout |
| `SEARCH_EMBEDDING_MAX_RETRIES` | 0 | query embedding retries |
| `SEARCH_VECTOR_TIMEOUT_MS` | 3000 | `$vectorSearch` maxTimeMS |
| `SEARCH_SEMANTIC_DEADLINE_MS` | 5000 | embedding + vector search together |
| `SEARCH_KEYWORD_TIMEOUT_MS` | 5000 | keyword search maxTimeMS |
| `SEARCH_EMPTY_SEMANTIC_FALLBACK` | keyword | `keyword` or `none` |
| `SEARCH_CIRCUIT_BREAKER_THRESHOLD` | 5 | failures in a row that open the circuit |
| `SEARCH_CIRCUIT_BREAKER_RESET_MS` | 30000 | how long it stays open |
| `SEARCH_CIRCUIT_BREAKER_HALF_OPEN_REQUESTS` | 1 | test calls while half open |
| `SEARCH_ANALYTICS_ENABLED` | true | |
| `SEARCH_ANALYTICS_RETENTION_DAYS` | 90 | |
| `SEARCH_ANALYTICS_FLUSH_MS` / `SEARCH_ANALYTICS_MAX_BUFFER` | 2000 / 5000 | |
| `SEARCH_SLOW_MS` | 1500 | the "slow" list |
| `SEARCH_FEEDBACK_WINDOW_HOURS` | 168 | |
| `SEARCH_FEEDBACK_RATE_LIMIT` | 30 | per IP per 15 minutes |

## 7. Tests

`backend/test/searchFallback.test.ts` mocks the index check to "ready", stands in for `$vectorSearch` and fakes
OpenAI. It covers:

- semantic success;
- fallback on timeout, 429, 5xx and network errors, a missing index, a failed or timed-out vector search, and
  `mode=semantic`;
- the empty-result policy, and keyword mode not counting as a fallback;
- `no-store` caching;
- the circuit breaker opening, failing fast, half-open recovery, and which errors count;
- retries and non-retryable errors, and the error-to-reason mapping;
- events: one per first page, text only with consent, personal queries skipped, analytics turned off, and a failing
  write that doesn't break the search and is retried;
- feedback: create and update, validation, comment cleaning, ownership, and CSRF;
- admin: access control, an empty period, the formulas (satisfaction over feedback), lists, period validation and
  buckets.
