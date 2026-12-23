# Smart search evaluation suite

Admin > **Search evaluation** (`/admin/assistant-evaluation`) measures how good Smart search
([SEMANTIC_SEARCH.md](SEMANTIC_SEARCH.md)) really is. You write test queries whose right answers you know. The suite
runs them through the **real search service**, scores every ranked list, and keeps the figures. You can then compare
strategies (semantic / keyword / hybrid) and catch a change that made search worse.

It is separate from customer search analytics ([SEARCH_ANALYTICS.md](SEARCH_ANALYTICS.md)):

- evaluation searches are **not** recorded as shopper events;
- shopper data is **not** used here.

Every figure on the page is computed from stored results. Nothing is estimated or hardcoded.

## 1. How to use it

1. **Create a dataset.** In the *Dataset* bar, click **New dataset**, e.g. "Core catalogue queries". Every comparison
   is made inside one dataset, so the figures are always measured on the same cases.
2. **Add test cases.** On the *Test cases* tab, click **New test case**:
   - **Query**: what a shopper would type (`running shoes for men`).
   - **Query category**: your own grouping for filtering and runs (`shoes`, `typos`, `bangla`...).
   - **Expected products**: search the catalogue and add the products a good answer contains. Grade each one:
     **3** = perfect, **2** = good, **1** = acceptable.
   - **Intent** (optional, checked deterministically): expected categories, attributes (`waterproof`, `16GB RAM`),
     a price cap. Turn on **"Count other products that fit these criteria as slightly relevant"** to let products that fit these criteria
     count as grade 1 even if you didn't list them.
   - **Pass threshold** (0–1, default 0.5): the NDCG@K a case needs to pass, or the share of top-K results that fit
     the intent when no products are listed.
   - **Priority** (high / medium / low) and **Active**. Inactive cases are kept but never run.

   A case needs expected products, or at least one intent criterion.
3. **Run.** Click **Run evaluation** and choose:
   - the cases: all active, selected ones, one query category, or one priority;
   - the strategies: pick several to compare them on exactly the same cases and settings;
   - K (1–10) and, optionally, a label such as "after synonym change".

   You can also tick cases in the table and click **Run selected**, or use the ▶ button on one row. The run goes to a
   background job. The page shows its progress, and you can leave and come back.
4. **Read the run.** Open it from the *Runs* tab:
   - metrics per strategy, with the best value of each row highlighted;
   - the strategy bar chart;
   - performance violations;
   - the regression check against the baseline, or any earlier run picked in *Compare with*;
   - every case result: expected vs retrieved products, grades, the failure reason, latency and fallback.

   Failed cases come first.
5. **Save a baseline.** Under the run, click **Save Hybrid as baseline** (one button per strategy). Later runs are checked against it
   automatically. If the run is *worse* than the current baseline, the page asks for confirmation, so a worse run never
   replaces a good baseline by itself.
6. **Watch trends** on the *Overview* tab:
   - stat cards: total runs and cases, P@5, R@5, F1, MRR, NDCG@5, average latency, and regressions in the last run;
   - trend charts: precision, recall, F1, NDCG and latency over the last 20 runs, per strategy;
   - semantic vs keyword vs hybrid on the last run;
   - passed/failed cases per run;
   - the active baselines.

## 2. Architecture (MVC)

```
Admin page (React)  ──HTTP──▶  routes/adminAssistantEvaluationRoutes.ts  (auth + admin + Zod + rate limit)
                                   │
                                   ▼
                     controllers/assistantEvaluationController.ts
                                   │
         ┌─────────────────────────┼──────────────────────────────┐
         ▼                         ▼                              ▼
 services/assistantEvaluation/  runner.ts (queue, worker,     reports.ts (JSON, compare,
 assistant-evaluation.service.ts   locking, cancel, recovery)    baselines, overview)
 (evaluateCase / evaluateBatch,                   │
  summarize, thresholds, regression)              │
         │                                        ▼
         ├── metrics.ts (pure formulas)   models/Evaluation{Dataset,Case,Run,Result,Baseline}.ts
         ├── intent.ts  (deterministic intent check)
         ▼
 services/semanticSearch/hybridSearch.ts → semanticSearch()   ← the same function the shop uses
```

- **Single evaluation:** `evaluateCase(case, strategy, {k, useHints})`.
- **Batch evaluation:** `evaluateBatch(cases, strategies, {onResult, shouldStop, pauseMs})`.
- **Worker** (`startEvaluationWorker`, started by `server.js`):
  - claims one queued run at a time with an atomic `findOneAndUpdate` plus a lock token, so several server instances
    never work the same run;
  - renews the lock as it goes, and stores each result as soon as it exists;
  - a run whose worker died is requeued after `ASSISTANT_EVALUATION_STALE_MS`, and its stored results are not searched
    again;
  - on shutdown the search in progress finishes and the run goes back to the queue.

**Not touching production:**

- The service is called directly, so no shopper analytics event is written.
- `cache: false`: shoppers' ranking cache is neither read nor written.
- Searches run one at a time with `ASSISTANT_EVALUATION_CASE_DELAY_MS` between them.
- No OpenAI call is made beyond the query embedding the real search needs. That embedding is cached, so semantic and
  hybrid share one per query; keyword needs none. There is no LLM judge.

## 3. Schema

| Model | Main fields |
|---|---|
| `EvaluationDataset` | `name` (unique, case-insensitive), `description`, `nextCaseNumber`, `createdBy` |
| `EvaluationCase` | `dataset`, `caseId` (`TC-001`, unique per dataset), `query`, `queryCategory`, `expectedProducts [{product, grade 1-3}]`, `expectedCategories`, `expectedAttributes`, `expectedIntent`, `maxPrice`, `minRelevance`, `judgeByMetadata`, `priority`, `active` |
| `EvaluationRun` | `dataset`, `label`, `strategies`, `selection`, `cases`, `k`, `useHints`, `status` (queued/running/completed/failed/cancelled), `progress {done,total}`, `metrics {strategy: EvaluationMetrics}`, `thresholds`, `violations`, `regression`, `config` (search settings snapshot), `catalogAtStart/End`, `cancelRequested`, `lockToken`, `lockedUntil`, `startedAt`, `completedAt` |
| `EvaluationResult` | `run`, `case`, `caseRef`, `strategy`, `query`, `expectedProducts`, `retrieved [{product, rank, grade, fitsIntent, score}]`, `metrics`, `intent {score, mismatchedCategories}`, `latencyMs`, `searchMode`, `fallbackUsed`, `fallbackReason`, `errorStage`, `totalResults`, `passed`, `failureReason`, `error`. Unique on (run, case, strategy) |
| `EvaluationBaseline` | `dataset`, `run`, `strategy`, `label`, `metrics` (copied), `config`, `active`. At most one active per (dataset, strategy); old ones are kept as history |

Deleting a dataset deletes its cases, runs, results and baselines. This is refused while one of its runs is queued or
running. The shared request and response types are in `shared/src/assistantEvaluation.ts`.

## 4. Formulas

The search returns up to 10 results. Each result `i` (rank `i+1`) gets a grade `g_i`:

- the grade listed in the case (1–3); else
- 1 if *"count other products that fit"* is on and the product fits the intent; else
- 0.

`E` is the number of expected products.

| Metric | Formula |
|---|---|
| Precision@K | (results in top K with g > 0) / **K**. A short list is not rewarded |
| Recall@K | (expected products in top K) / E. Not defined when E = 0, so those cases are left out of the average |
| F1@K | 2·P·R / (P + R) with P = Precision@K and R = Recall@K; 0 when both are 0 |
| MRR | mean over cases of 1 / rank of the first result with g > 0 (0 if none) |
| DCG@K | Σ_{i<K} (2^{g_i} − 1) / log2(i + 2) |
| NDCG@K | DCG@K / IDCG@K, where IDCG ranks every known relevant grade best-first. Graded: a grade-3 product at rank 1 is worth more than a grade-1 one |
| Hit rate | share of cases with at least one relevant result in the top K |
| Intent score | share of the top-K results that fit every intent criterion: in an expected category (or its subcategories), within the price cap, and matching at least half the attributes in title, brand, tags or description |
| Latency | avg, median, and p95/p99 (nearest-rank) of each search's wall time |
| Error rate | searches that threw / all searches |
| Fallback rate | semantic/hybrid searches answered by keywords instead / all |
| Embedding / vector failure rate | fallbacks caused by the embedding step / by the vector search |
| Zero-result rate | searches with no results |

**Pass/fail.** A case fails with the first reason that applies:

1. `error`
2. `no_results`
3. `no_relevant_in_top_k`: products were expected and none is in the top K
4. `below_threshold`: NDCG@K < the case's threshold
5. `intent_mismatch`: no graded products, and the intent score < the threshold

## 5. API (`/api/v1/admin/assistant-evaluation`, also `/api/admin/...`)

All routes need an admin token. Writes are refused with 503 `EVALUATION_DISABLED` when the suite is turned off, and are
rate limited (`ASSISTANT_EVALUATION_RATE_LIMIT`). Bodies and queries are checked with Zod (400 `VALIDATION_ERROR`).
A malformed id gives 404.

| Method & path | What |
|---|---|
| `GET /overview?datasetId=` | totals, the latest completed run, regression count, active runs, trend (last 20), baselines, settings |
| `GET /datasets` · `POST /datasets` · `PATCH /datasets/:id` · `DELETE /datasets/:id` | dataset CRUD. 409 `CONFLICT` for a duplicate name, 409 `EVALUATION_BUSY` when deleting during a run |
| `GET /cases?datasetId=&queryCategory=&priority=&active=&search=&page=&limit=` | paged cases, plus the query categories in use |
| `POST /cases` · `GET /cases/:id` · `PATCH /cases/:id` · `DELETE /cases/:id` | case CRUD. 400 `INVALID_EXPECTED_PRODUCTS` when an expected product doesn't exist |
| `POST /run` | `{datasetId, strategies[], selection: {type:'all'} \| {type:'cases', caseIds} \| {type:'category', queryCategory} \| {type:'priority', priority}, k?, useHints?, label?}`. Returns 202 with the queued run. 409 `EVALUATION_BUSY` when `ASSISTANT_EVALUATION_MAX_CONCURRENT_RUNS` runs are active, 409 `EVALUATION_NO_CASES`, 409 when over `MAX_CASES_PER_RUN` |
| `POST /run/:runId/cancel` | a queued run is cancelled at once; a running one after the current search. Results so far are kept |
| `GET /runs?datasetId=&status=&page=&limit=` · `GET /runs/:runId` | run history and one run. Poll `/runs/:runId` for progress |
| `GET /results/:runId?strategy=&passed=&page=&limit=` | case results, failed first |
| `POST /baselines` | `{runId, strategy, label?, force?}`. 409 `EVALUATION_RUN_NOT_FINISHED`; 409 `BASELINE_WORSE` unless `force: true` |
| `GET /compare?runId=&againstRunId=` | strategies side by side, the best of each metric, and regression reports against the baselines, or against `againstRunId` |

Starting a run and saving a baseline are written to the audit log (`search_evaluation.run`,
`search_evaluation.baseline`).

## 6. Baselines and regression

A baseline is a snapshot of one strategy's metrics from a completed run, with the search settings it ran under.

When a run completes, each strategy is compared metric by metric with that strategy's active baseline:

- quality metrics: P@5, R@5, F1, MRR, NDCG@5, hit rate;
- speed and reliability: average and p95 latency, error rate, fallback rate.

A metric **regressed** when it moved the wrong way by more than `ASSISTANT_EVALUATION_REGRESSION_THRESHOLD`, measured
relative to the baseline (0.05 = 5 %). From a baseline value of 0, the absolute change is used. Smaller moves are
"unchanged". The report is stored on the run (`regression`) and counted on the overview.

**Saving a baseline:**

- A new baseline is compared on NDCG@5 (else F1, else P@5).
- If it scores lower than the current one, the API answers 409 `BASELINE_WORSE`. The page then asks "replace anyway?"
  and only then sends `force: true`.
- The old baseline stays as history.

Every run also records:

- `config`: the search settings in force (embedding model and dimensions, hybrid weights, index state, keyword engine);
- `catalogChanged`: set when products were added or edited during the run.

Read a regression together with those two, since a catalogue change can move the figures on its own.

## 7. Sample dataset

| Case | Query | Category | Expected | Intent | Priority |
|---|---|---|---|---|---|
| TC-001 | `nike running shoes` | shoes | Nike Air Max 270 (3), Adidas Ultraboost (1) | — | high |
| TC-002 | `laptop for office work` | laptops | — | categories `laptops`, count matching products | medium |
| TC-003 | `waterproof jacket under 5000` | apparel | Rain Shell Jacket (3) | attribute `waterproof`, max price 5000 | medium |
| TC-004 | `nkie shoes` (typo) | typos | Nike Air Max 270 (3) | — | low |

## 8. Sample report (shape of a completed run, hybrid strategy)

The values below only show the format. Your figures come from your own catalogue and cases.

```json
{
  "status": "completed", "k": 5, "progress": { "done": 12, "total": 12 },
  "metrics": { "hybrid": {
    "cases": 4, "passed": 3, "failed": 1,
    "precision5": 0.35, "recall5": 0.875, "f1": 0.5, "mrr": 0.875, "ndcg5": 0.81, "hitRate": 1,
    "latency": { "avg": 412, "median": 390, "p95": 610, "p99": 610 },
    "errorRate": 0, "fallbackRate": 0, "embeddingFailureRate": 0, "vectorFailureRate": 0, "zeroResultRate": 0
  } },
  "violations": [],
  "regression": [{ "strategy": "hybrid", "threshold": 0.05, "regressions": 1, "improvements": 0,
    "changes": [{ "metric": "ndcg5", "baseline": 0.9, "current": 0.81, "relative": -0.1, "status": "regressed" }] }]
}
```

## 9. Testing

```
cd backend
npm test          # includes test/assistantEvaluation.test.ts
```

`test/assistantEvaluation.test.ts` makes no live OpenAI call. It uses in-memory MongoDB, a fake embedding endpoint and a
`$vectorSearch` stand-in. It covers:

- Precision@K, Recall@K, F1, MRR, NDCG and hit rate against hand-computed values;
- percentiles, grading and the failure reasons;
- invalid expected products on create and update; a malformed id; an empty dataset;
- admin access (401/403); the suite turned off;
- a three-strategy run end to end: results stored, at most one embedding per query, no shopper analytics written;
- runs by priority and by category; one run at a time (`EVALUATION_BUSY`) and cancelling;
- strategy comparison; an embedding failure recorded as a fallback;
- performance threshold violations;
- baselines: creation, `BASELINE_WORSE`, `force`, history, and regression detection; a run not finished as a baseline;
- the overview figures.

## 10. Configuration (`backend/.env`)

| Variable | Default | Meaning |
|---|---|---|
| `ASSISTANT_EVALUATION_ENABLED` | `true` | `false`: read-only, nothing can be created or run |
| `ASSISTANT_EVALUATION_MAX_CONCURRENT_RUNS` | `1` | runs queued or running at once (1–10) |
| `ASSISTANT_EVALUATION_DEFAULT_K` | `5` | K when a run doesn't set it (1–10) |
| `ASSISTANT_EVALUATION_REGRESSION_THRESHOLD` | `0.05` | relative change that counts as a regression |
| `ASSISTANT_EVALUATION_MAX_CASES_PER_RUN` | `200` | cases one run may take |
| `ASSISTANT_EVALUATION_CASE_DELAY_MS` | `150` | pause between searches |
| `ASSISTANT_EVALUATION_MAX_AVG_LATENCY_MS` / `_MAX_P95_LATENCY_MS` / `_MAX_ERROR_RATE` | `1000` / `2000` / `0.01` | performance targets |
| `ASSISTANT_EVALUATION_POLL_MS` / `_STALE_MS` | `10000` / `120000` | worker poll; requeue of a run whose worker stopped |
| `ASSISTANT_EVALUATION_WORKER` | on | `off`: this process doesn't work runs |
| `ASSISTANT_EVALUATION_RATE_LIMIT` | `120` | admin writes per IP per 15 minutes |

## 11. Known limitations

- **Shared limits.** Evaluation searches use the same OpenAI key and the same embedding circuit breaker as shoppers. A
  long run while OpenAI is failing can open the breaker for everyone for a short time. Keep runs modest and the case
  delay on.
- **Query embedding cache is shared.** Semantic and hybrid reuse one embedding per query, which is intended. Latency
  for a repeated query therefore excludes the embedding call; the first run after a restart is slower.
- **Live catalogue.** Runs search the real catalogue, not a frozen copy. `catalogChanged` flags edits during a run, but
  a product deleted after a case was written shows as "(deleted product)" and counts as missed.
- **Intent is deterministic.** Attributes are matched as words in the product's text, with no synonyms. There is no
  LLM judge, so `expectedIntent` is a note for people.
- **Precision@K penalises small catalogues.** With fewer than K relevant products, P@K can't reach 1; read it together
  with recall and NDCG.
- **One search at a time.** This is by design, to protect production. A 200-case, three-strategy run takes a few
  minutes.
