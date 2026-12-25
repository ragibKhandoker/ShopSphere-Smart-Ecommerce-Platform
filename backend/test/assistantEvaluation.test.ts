// Smart search evaluation suite (docs/ASSISTANT_EVALUATION.md).
//
//   npm test
//
// Metric formulas are checked against hand-computed values; the runner, comparison, baselines and regression run
// end to end against an in-memory MongoDB. As in searchFallback.test.ts, the Atlas index check is mocked and
// $vectorSearch is answered by a stand-in; OpenAI is never called (fetch is replaced for its address).

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
process.env.OPENAI_API_KEY = 'sk-test-key';
process.env.OPENAI_BASE_URL = 'http://openai.test/v1';
process.env.OPENAI_EMBEDDING_DIMENSIONS = '64';
process.env.SEMANTIC_EMBEDDING_WORKER = 'off';
process.env.SEMANTIC_RESULT_CACHE_SECONDS = '0';
process.env.SEARCH_EMBEDDING_TIMEOUT_MS = '300';
process.env.SEARCH_EMBEDDING_MAX_RETRIES = '0';
process.env.SEARCH_CIRCUIT_BREAKER_THRESHOLD = '50';
process.env.ASSISTANT_EVALUATION_WORKER = 'off'; // the tests drive the runner with processNextRun()
process.env.ASSISTANT_EVALUATION_CASE_DELAY_MS = '0';
process.env.ASSISTANT_EVALUATION_RATE_LIMIT = '10000';

mock.module(new URL('../src/services/semanticSearch/searchIndexes.ts', import.meta.url).href, {
  namedExports: {
    vectorIndexDefinition: () => ({}),
    textIndexDefinition: () => ({}),
    searchIndexStates: async () => ({ vector: 'ready', text: 'missing', problem: null }),
    forgetIndexStates: () => {},
    ensureSearchIndexes: async () => ({ vector: 'unchanged', text: 'unchanged' }),
  },
});

const { default: app } = await import('../src/app.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: User } = await import('../src/models/User.js');
const { default: SemanticSearchEvent } = await import('../src/models/SemanticSearchEvent.ts');
const { default: EvaluationRun } = await import('../src/models/EvaluationRun.ts');
const { default: EvaluationResult } = await import('../src/models/EvaluationResult.ts');
const { default: EvaluationBaseline } = await import('../src/models/EvaluationBaseline.ts');
const { embeddingBreaker } = await import('../src/services/semanticSearch/circuitBreaker.ts');
const { clearQueryEmbeddingCache } = await import('../src/services/semanticSearch/queryEmbeddings.ts');
const M = await import('../src/services/assistantEvaluation/metrics.ts');
const S = await import('../src/services/assistantEvaluation/assistant-evaluation.service.ts');
const { processNextRun, regressionAgainstBaselines, resetEvaluationWorker } = await import('../src/services/assistantEvaluation/runner.ts');

type Metrics = import('@shopsphere/shared').EvaluationMetrics;

// ---------- Fake OpenAI ----------

const realFetch = globalThis.fetch;
let calls = 0;
let failEmbeddings = false;
const vectorOf = (text: string) => Array.from(crypto.createHash('sha512').update(text).digest(), (b) => b / 255);

before(() => {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url instanceof Request ? url.url : url);
    if (!href.startsWith('http://openai.test/')) return realFetch(url, init);
    calls++;
    if (failEmbeddings) return new Response(JSON.stringify({ error: { message: 'down' } }), { status: 500, headers: { 'content-type': 'application/json' } });
    const { input } = JSON.parse(String(init?.body ?? '{}')) as { input: string[] };
    return new Response(JSON.stringify({ data: input.map((t, index) => ({ index, embedding: vectorOf(t) })) }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
});

// ---------- $vectorSearch stand-in: products whose title shares a word with the query, best first ----------

const realAggregate = Product.aggregate.bind(Product);
before(() => {
  (Product as unknown as { aggregate: unknown }).aggregate = (pipeline: Record<string, unknown>[] = []) => {
    if (!pipeline[0] || !('$vectorSearch' in pipeline[0])) return realAggregate(pipeline as never);
    const run = async () => {
      const docs = await Product.find({ status: { $nin: ['draft', 'archived'] } }).select('_id title').sort({ title: 1 }).lean();
      return docs.map((d, i) => ({ _id: d._id, title: d.title, score: 0.9 - i * 0.01 }));
    };
    const promise = run();
    return Object.assign(promise, { option: () => promise });
  };
});

// ---------- Database ----------

let mongod: MongoMemoryServer;
const tokens = { admin: '', customer: '' };
const ids: Record<'nike' | 'adidas' | 'thinkpad' | 'macbook', string> = { nike: '', adidas: '', thinkpad: '', macbook: '' };
const admin = (r: request.Test) => r.set('Authorization', `Bearer ${tokens.admin}`);
const BASE = '/api/v1/admin/assistant-evaluation';

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Product.init(), Category.init(), EvaluationRun.init(), EvaluationResult.init(), EvaluationBaseline.init()]);
  await Category.create([{ name: 'Shoes', slug: 'shoes' }, { name: 'Laptops', slug: 'laptops' }]);
  const made = await Product.create([
    { title: 'Nike Air Max 270', brand: 'Nike', category: 'shoes', price: 12_000, stock: 5, image: 'https://example.com/a.jpg', shortDescription: 'Running shoes', tags: ['running'] },
    { title: 'Adidas Ultraboost Running Shoes', brand: 'Adidas', category: 'shoes', price: 15_000, stock: 5, image: 'https://example.com/b.jpg' },
    { title: 'ThinkPad E14 Laptop', brand: 'Lenovo', category: 'laptops', price: 75_000, stock: 5, image: 'https://example.com/c.jpg' },
    { title: 'MacBook Air Laptop', brand: 'Apple', category: 'laptops', price: 140_000, stock: 5, image: 'https://example.com/d.jpg' },
  ]);
  [ids.nike, ids.adidas, ids.thinkpad, ids.macbook] = made.map((p: { _id: unknown }) => String(p._id));
  for (const [who, role] of [['admin', 'admin'], ['customer', 'customer']] as const) {
    await User.create({ name: `${who} Test`, email: `eval-${who}@example.com`, password: 'Secret123', role, phone: '+8801712345678', isEmailVerified: true });
    const res = await request(app).post('/api/v1/auth/login').send({ email: `eval-${who}@example.com`, password: 'Secret123' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
});

beforeEach(() => {
  calls = 0;
  failEmbeddings = false;
  clearQueryEmbeddingCache();
  embeddingBreaker.reset();
  resetEvaluationWorker();
  delete process.env.ASSISTANT_EVALUATION_ENABLED;
  delete process.env.ASSISTANT_EVALUATION_MAX_AVG_LATENCY_MS;
});

after(async () => {
  globalThis.fetch = realFetch;
  await mongoose.disconnect();
  await mongod.stop();
});

const newDataset = async (name: string) => {
  const res = await admin(request(app).post(`${BASE}/datasets`)).send({ name });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.dataset.id as string;
};

const addCase = async (body: Record<string, unknown>) => {
  const res = await admin(request(app).post(`${BASE}/cases`)).send(body);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.case;
};

/** Queues a run and works it off to the end, as the background worker would. */
const runToEnd = async (body: Record<string, unknown>) => {
  const res = await admin(request(app).post(`${BASE}/run`)).send(body);
  assert.equal(res.status, 202, JSON.stringify(res.body));
  while (await processNextRun()) {
    /* until the queue is empty */
  }
  const run = await admin(request(app).get(`${BASE}/runs/${res.body.run.id}`));
  assert.equal(run.status, 200);
  return run.body.run;
};

const metricsWith = (over: Partial<Metrics>): Metrics => ({
  cases: 10, passed: 8, failed: 2,
  precision3: 0.6, precision5: 0.5, precision10: 0.3,
  recall3: 0.5, recall5: 0.7, recall10: 0.9,
  f1: 0.58, mrr: 0.75, ndcg5: 0.8, ndcg10: 0.82, hitRate: 0.9, intentScore: 0.8,
  latency: { avg: 500, median: 450, p95: 900, p99: 1200 },
  errorRate: 0, fallbackRate: 0, embeddingFailureRate: 0, vectorFailureRate: 0, zeroResultRate: 0,
  ...over,
});

const close = (actual: number | null, expected: number, eps = 1e-4) => assert.ok(actual !== null && Math.abs(actual - expected) < eps, `${actual} ≉ ${expected}`);

// =====================================================================

describe('Metric formulas', () => {
  it('Precision@K divides by K, counting graded results only', () => {
    assert.equal(M.precisionAtK([3, 0, 2, 0, 1], 5), 0.6);
    assert.equal(M.precisionAtK([3, 0, 2], 3), 2 / 3);
    assert.equal(M.precisionAtK([3, 0], 5), 0.2); // a short list is not rewarded
    assert.equal(M.precisionAtK([], 5), 0);
  });

  it('Recall@K over the expected products; null when none are expected', () => {
    assert.equal(M.recallAtK([true, false, true, false], 3, 4), 0.5);
    assert.equal(M.recallAtK([true, true], 10, 2), 1);
    assert.equal(M.recallAtK([false, false], 5, 0), null);
  });

  it('F1 is the harmonic mean, 0 when both are 0', () => {
    close(M.f1Score(0.6, 0.5), 0.545454);
    assert.equal(M.f1Score(0, 0), 0);
    assert.equal(M.f1Score(0.5, null), null);
  });

  it('MRR: 1 / rank of the first relevant result', () => {
    assert.equal(M.reciprocalRank([0, 0, 2]), 1 / 3);
    assert.equal(M.reciprocalRank([1, 3]), 1);
    assert.equal(M.reciprocalRank([0, 0]), 0);
  });

  it('NDCG uses graded relevance (2^g − 1) / log2(i + 2)', () => {
    // DCG of [3,2,0] = 7/1 + 3/log2(3) = 8.89279
    close(M.dcgAtK([3, 2, 0], 3), 8.89279);
    assert.equal(M.ndcgAtK([3, 2, 0], [2, 3], 3), 1);
    // [0,3,2]: 7/log2(3) + 3/2 = 5.91650 → 5.91650 / 8.89279
    close(M.ndcgAtK([0, 3, 2], [3, 2], 3), 0.665313);
    // A grade-1 product first beats nothing but loses to the grade-3 one first.
    assert.ok(M.ndcgAtK([1, 3], [3, 1], 2)! < M.ndcgAtK([3, 1], [3, 1], 2)!);
    assert.equal(M.ndcgAtK([0, 0], [], 5), null);
  });

  it('Hit rate, percentiles and median', () => {
    assert.equal(M.hitAtK([0, 0, 1], 2), false);
    assert.equal(M.hitAtK([0, 0, 1], 3), true);
    const tens = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    assert.equal(M.percentile(tens, 95), 100);
    assert.equal(M.percentile(tens, 50), 50);
    assert.equal(M.median(tens), 55);
    assert.equal(M.median([3, 1, 2]), 2);
    assert.equal(M.percentile([], 95), null);
  });

  it('gradeResults uses listed grades and, when asked, the metadata of unlisted products', () => {
    const c = { expectedProducts: [{ product: 'a', grade: 3 as const }, { product: 'b', grade: 1 as const }], judgeByMetadata: true };
    const g = S.gradeResults(['x', 'a', 'y'], [true, false, false], c);
    assert.deepEqual(g.grades, [1, 3, 0]);
    assert.deepEqual(g.isExpected, [false, true, false]);
    assert.deepEqual([...g.ideal].sort(), [1, 1, 3]);
  });

  it('failureOf gives the first reason a case failed', () => {
    const base = { error: null, totalResults: 5, totalExpected: 2, hit: true, ndcgK: 0.9, intentScore: null };
    assert.equal(S.failureOf(base, 0.5), null);
    assert.equal(S.failureOf({ ...base, error: 'boom' }, 0.5), 'error');
    assert.equal(S.failureOf({ ...base, totalResults: 0 }, 0.5), 'no_results');
    assert.equal(S.failureOf({ ...base, hit: false }, 0.5), 'no_relevant_in_top_k');
    assert.equal(S.failureOf({ ...base, ndcgK: 0.3 }, 0.5), 'below_threshold');
    assert.equal(S.failureOf({ ...base, totalExpected: 0, ndcgK: null, intentScore: 0.2 }, 0.5), 'intent_mismatch');
  });
});

describe('Regression and performance thresholds', () => {
  it('a drop past the threshold is a regression; small moves are unchanged', () => {
    const changes = S.compareMetrics(metricsWith({}), metricsWith({ ndcg5: 0.7, latency: { avg: 520, median: 450, p95: 900, p99: 1200 }, mrr: 0.9 }), 0.05);
    const by = Object.fromEntries(changes.map((c) => [c.metric, c]));
    assert.equal(by.ndcg5.status, 'regressed'); // −12.5 %
    close(by.ndcg5.relative, -0.125);
    assert.equal(by.avgLatency.status, 'unchanged'); // +4 %
    assert.equal(by.mrr.status, 'improved');
    assert.equal(by.precision5.status, 'unchanged');
  });

  it('lower-is-better metrics regress when they rise, also from 0', () => {
    const by = Object.fromEntries(S.compareMetrics(metricsWith({}), metricsWith({ errorRate: 0.2 }), 0.05).map((c) => [c.metric, c]));
    assert.equal(by.errorRate.status, 'regressed');
  });

  it('checkThresholds records every target a strategy missed', () => {
    const v = S.checkThresholds(
      { hybrid: metricsWith({ latency: { avg: 1500, median: 1400, p95: 2500, p99: 3000 }, errorRate: 0.1 }), keyword: metricsWith({}) },
      { maxAvgLatencyMs: 1000, maxP95LatencyMs: 2000, maxErrorRate: 0.01 },
    );
    assert.deepEqual(v.map((x) => `${x.strategy}:${x.metric}`).sort(), ['hybrid:avgLatency', 'hybrid:errorRate', 'hybrid:p95Latency']);
  });
});

describe('Admin API', () => {
  it('needs an admin: 401 without a token, 403 for a customer', async () => {
    assert.equal((await request(app).get(`${BASE}/overview`)).status, 401);
    const res = await request(app).get(`${BASE}/overview`).set('Authorization', `Bearer ${tokens.customer}`);
    assert.equal(res.status, 403);
  });

  it('refuses expected products that do not exist, on create and on update', async () => {
    const datasetId = await newDataset('Invalid products');
    const missing = new mongoose.Types.ObjectId().toString();
    const bad = await admin(request(app).post(`${BASE}/cases`)).send({ datasetId, query: 'nike shoes', expectedProducts: [{ productId: missing, grade: 3 }] });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, 'INVALID_EXPECTED_PRODUCTS');

    const ok = await addCase({ datasetId, query: 'nike shoes', expectedProducts: [{ productId: ids.nike, grade: 3 }] });
    assert.match(ok.caseId, /^TC-\d{3}$/);
    const upd = await admin(request(app).patch(`${BASE}/cases/${ok.id}`)).send({ expectedProducts: [{ productId: missing, grade: 2 }] });
    assert.equal(upd.status, 400);
    assert.equal(upd.body.code, 'INVALID_EXPECTED_PRODUCTS');

    const badGrade = await admin(request(app).post(`${BASE}/cases`)).send({ datasetId, query: 'nike', expectedProducts: [{ productId: ids.nike, grade: 5 }] });
    assert.equal(badGrade.status, 400);
  });

  it('treats a malformed id as not found', async () => {
    const res = await admin(request(app).get(`${BASE}/runs/not-an-id`));
    assert.equal(res.status, 404);
    assert.equal(res.body.code, 'EVALUATION_RUN_NOT_FOUND');
  });

  it('a dataset with no active cases cannot be run', async () => {
    const datasetId = await newDataset('Empty');
    const res = await admin(request(app).post(`${BASE}/run`)).send({ datasetId, strategies: ['hybrid'], selection: { type: 'all' } });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'EVALUATION_NO_CASES');
  });

  it('when turned off, writes are refused', async () => {
    process.env.ASSISTANT_EVALUATION_ENABLED = 'false';
    try {
      const res = await admin(request(app).post(`${BASE}/datasets`)).send({ name: 'Off' });
      assert.equal(res.status, 503);
      assert.equal(res.body.code, 'EVALUATION_DISABLED');
    } finally {
      // Not left to beforeEach: the next group's before() runs earlier than that.
      delete process.env.ASSISTANT_EVALUATION_ENABLED;
    }
  });
});

describe('Runner, comparison and baselines', () => {
  let datasetId = '';

  before(async () => {
    datasetId = await newDataset('Core queries');
    await addCase({ datasetId, query: 'nike running shoes', queryCategory: 'shoes', expectedProducts: [{ productId: ids.nike, grade: 3 }, { productId: ids.adidas, grade: 1 }], priority: 'high' });
    await addCase({ datasetId, query: 'laptop for work', queryCategory: 'laptops', expectedCategories: ['laptops'], judgeByMetadata: true, priority: 'medium' });
  });

  it('runs every case with all three strategies through the real search, without customer analytics or extra embeddings', async () => {
    const eventsBefore = await SemanticSearchEvent.countDocuments();
    const run = await runToEnd({ datasetId, strategies: ['semantic', 'keyword', 'hybrid'], selection: { type: 'all' }, label: 'First' });

    assert.equal(run.status, 'completed');
    assert.deepEqual(run.progress, { done: 6, total: 6 });
    for (const s of ['semantic', 'keyword', 'hybrid']) {
      const m = run.metrics[s];
      assert.ok(m, `metrics for ${s}`);
      assert.equal(m.cases, 2);
      assert.equal(m.passed + m.failed, 2);
      assert.ok(m.latency.avg !== null && m.latency.p95 !== null);
    }
    assert.equal(await EvaluationResult.countDocuments({ run: run.id }), 6);
    // One embedding per query at most: semantic and hybrid share it, keyword needs none.
    assert.ok(calls <= 2, `${calls} embedding calls`);
    assert.equal(await SemanticSearchEvent.countDocuments(), eventsBefore);

    const results = await admin(request(app).get(`${BASE}/results/${run.id}?strategy=keyword`));
    assert.equal(results.status, 200);
    assert.equal(results.body.results.length, 2);
    const nike = results.body.results.find((r: { query: string }) => r.query === 'nike running shoes');
    const found = nike.retrieved.find((p: { productId: string }) => p.productId === ids.nike);
    assert.ok(found, 'the expected product is among the results');
    assert.equal(found.grade, 3); // graded from the case, not from the search score
    assert.ok(nike.retrieved.every((p: { grade: number }, i: number, all: unknown[]) => p.grade >= 0 && all.length <= 10));
  });

  it('runs only the selected cases, a category or a priority', async () => {
    const run = await runToEnd({ datasetId, strategies: ['keyword'], selection: { type: 'priority', priority: 'high' } });
    assert.equal(run.progress.total, 1);
    const cat = await runToEnd({ datasetId, strategies: ['keyword'], selection: { type: 'category', queryCategory: 'laptops' } });
    assert.equal(cat.progress.total, 1);
  });

  it('allows one run at a time: a second one is refused while the first is queued', async () => {
    const first = await admin(request(app).post(`${BASE}/run`)).send({ datasetId, strategies: ['keyword'], selection: { type: 'all' } });
    assert.equal(first.status, 202);
    const second = await admin(request(app).post(`${BASE}/run`)).send({ datasetId, strategies: ['hybrid'], selection: { type: 'all' } });
    assert.equal(second.status, 409);
    assert.equal(second.body.code, 'EVALUATION_BUSY');
    const cancel = await admin(request(app).post(`${BASE}/run/${first.body.run.id}/cancel`));
    assert.equal(cancel.status, 200);
    assert.equal(cancel.body.run.status, 'cancelled');
  });

  it('compares strategies on the same run and names the best of each metric', async () => {
    const run = await runToEnd({ datasetId, strategies: ['semantic', 'keyword', 'hybrid'], selection: { type: 'all' } });
    const res = await admin(request(app).get(`${BASE}/compare?runId=${run.id}`));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.strategies.length, 3);
    for (const key of ['precision5', 'recall5', 'f1', 'mrr', 'ndcg5', 'avgLatency', 'zeroResultRate', 'errorRate']) assert.ok(key in res.body.best);
  });

  it('records a failed embedding as a fallback, not as a crash', async () => {
    failEmbeddings = true;
    // Earlier runs left the query embeddings in MongoDB, and those would be used without asking OpenAI.
    await mongoose.connection.db!.collection('semanticqueries').deleteMany({});
    const run = await runToEnd({ datasetId, strategies: ['semantic'], selection: { type: 'all' } });
    assert.equal(run.status, 'completed');
    assert.equal(run.metrics.semantic.fallbackRate, 1);
    assert.equal(run.metrics.semantic.embeddingFailureRate, 1);
    const results = await admin(request(app).get(`${BASE}/results/${run.id}`));
    assert.ok(results.body.results.every((r: { fallbackUsed: boolean; searchMode: string }) => r.fallbackUsed && r.searchMode === 'keyword'));
  });

  it('records performance threshold violations on the run', async () => {
    process.env.ASSISTANT_EVALUATION_MAX_AVG_LATENCY_MS = '1';
    const run = await runToEnd({ datasetId, strategies: ['keyword'], selection: { type: 'all' } });
    assert.equal(run.thresholds.maxAvgLatencyMs, 1);
    const avg = run.metrics.keyword.latency.avg as number;
    assert.equal(run.violations.some((v: { metric: string }) => v.metric === 'avgLatency'), avg > 1);
  });

  it('saves a baseline; a worse run needs force, and regressions are measured against it', async () => {
    const good = await runToEnd({ datasetId, strategies: ['hybrid'], selection: { type: 'all' }, label: 'Good' });
    const saved = await admin(request(app).post(`${BASE}/baselines`)).send({ runId: good.id, strategy: 'hybrid' });
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.equal(saved.body.baseline.label, 'Good');

    // The next run's quality is made worse than the baseline's (its stored figures, so the check is deterministic).
    const next = await runToEnd({ datasetId, strategies: ['hybrid'], selection: { type: 'all' }, label: 'Worse' });
    const worse = metricsWith({ ...next.metrics.hybrid, ndcg5: Math.max(0, (good.metrics.hybrid.ndcg5 ?? 0.5) - 0.3), precision5: 0 });
    await EvaluationRun.updateOne({ _id: next.id }, { $set: { 'metrics.hybrid': worse } });

    const refused = await admin(request(app).post(`${BASE}/baselines`)).send({ runId: next.id, strategy: 'hybrid' });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'BASELINE_WORSE');
    assert.equal((await EvaluationBaseline.findOne({ dataset: datasetId, strategy: 'hybrid', active: true }).lean<{ run: unknown }>())?.run?.toString(), good.id);

    const reports = await regressionAgainstBaselines(datasetId, { hybrid: worse });
    assert.equal(reports.length, 1);
    assert.ok(reports[0].regressions > 0);
    assert.ok(reports[0].changes.some((c) => c.metric === 'precision5' && c.status === 'regressed'));

    const forced = await admin(request(app).post(`${BASE}/baselines`)).send({ runId: next.id, strategy: 'hybrid', force: true });
    assert.equal(forced.status, 201);
    assert.equal(await EvaluationBaseline.countDocuments({ dataset: datasetId, strategy: 'hybrid', active: true }), 1);
    assert.equal(await EvaluationBaseline.countDocuments({ dataset: datasetId, strategy: 'hybrid' }), 2); // history kept
  });

  it('a run that is not finished cannot become a baseline', async () => {
    const queued = await admin(request(app).post(`${BASE}/run`)).send({ datasetId, strategies: ['keyword'], selection: { type: 'all' } });
    const res = await admin(request(app).post(`${BASE}/baselines`)).send({ runId: queued.body.run.id, strategy: 'keyword' });
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'EVALUATION_RUN_NOT_FINISHED');
    await admin(request(app).post(`${BASE}/run/${queued.body.run.id}/cancel`));
  });

  it('overview reports the stored figures', async () => {
    const res = await admin(request(app).get(`${BASE}/overview?datasetId=${datasetId}`));
    assert.equal(res.status, 200);
    assert.equal(res.body.totals.cases, 2);
    assert.ok(res.body.totals.runs >= 5);
    assert.ok(res.body.latest);
    assert.ok(res.body.trend.length > 0);
    assert.equal(res.body.active.length, 0);
  });
});

