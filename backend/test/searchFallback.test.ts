// Smart search fallback, circuit breaker, feedback and search analytics (docs/SEARCH_ANALYTICS.md).
//
//   npm test
//
// In-memory MongoDB has no Atlas Vector Search, so the index check is mocked to say "ready" and the $vectorSearch
// stage is answered by a stand-in for Product.aggregate (every other pipeline runs for real). OpenAI is never called:
// fetch is replaced for its address.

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
process.env.SEMANTIC_SEARCH_RATE_LIMIT = '10000';
process.env.SEARCH_FEEDBACK_RATE_LIMIT = '10000';
process.env.SEARCH_EMBEDDING_TIMEOUT_MS = '300';
process.env.SEARCH_EMBEDDING_MAX_RETRIES = '0';
process.env.SEARCH_SEMANTIC_DEADLINE_MS = '2000';
process.env.SEARCH_CIRCUIT_BREAKER_THRESHOLD = '3';
process.env.SEARCH_CIRCUIT_BREAKER_RESET_MS = '60000';
process.env.SEARCH_ANALYTICS_FLUSH_MS = '60000'; // written by the tests themselves (flushSearchEvents)

// Atlas indexes: ready, as on a shop that ran `npm run search:indexes`. The text index isn't: keywords use the regex search.
let vectorState: 'ready' | 'missing' = 'ready';
mock.module(new URL('../src/services/semanticSearch/searchIndexes.ts', import.meta.url).href, {
  namedExports: {
    vectorIndexDefinition: () => ({}),
    textIndexDefinition: () => ({}),
    searchIndexStates: async () => ({ vector: vectorState, text: 'missing', problem: null }),
    forgetIndexStates: () => {},
    ensureSearchIndexes: async () => ({ vector: 'unchanged', text: 'unchanged' }),
  },
});

const { default: app } = await import('../src/app.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: User } = await import('../src/models/User.js');
const { default: SemanticSearchEvent } = await import('../src/models/SemanticSearchEvent.ts');
const { default: SearchFeedback } = await import('../src/models/SearchFeedback.ts');
const { CircuitBreaker, embeddingBreaker } = await import('../src/services/semanticSearch/circuitBreaker.ts');
const { embedTexts } = await import('../src/services/semanticSearch/embeddings.ts');
const { fallbackReasonOf } = await import('../src/services/semanticSearch/hybridSearch.ts');
const { EmbeddingError } = await import('../src/services/semanticSearch/types.ts');
const { clearQueryEmbeddingCache } = await import('../src/services/semanticSearch/queryEmbeddings.ts');
const { flushSearchEvents, recordSearchEvent, resetSearchRecorder, stopSearchRecorder } = await import('../src/services/searchAnalytics/recorder.ts');
const { cleanComment } = await import('../src/services/searchAnalytics/feedback.ts');
const { rate, windowOf, bucketsOf } = await import('../src/services/searchAnalytics/dashboard.ts');

// ---------- A fake OpenAI ----------

type Reply = { status: number; body?: unknown; delayMs?: number; network?: boolean };
const realFetch = globalThis.fetch;
let calls = 0;
let replies: Reply[] = [];

const vectorOf = (text: string) => Array.from(crypto.createHash('sha512').update(text).digest(), (b) => b / 255);
const ok = (input: string[]): Reply => ({ status: 200, body: { data: input.map((t, index) => ({ index, embedding: vectorOf(t) })) } });

before(() => {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url instanceof Request ? url.url : url);
    if (!href.startsWith('http://openai.test/')) return realFetch(url, init);
    calls++;
    const { input } = JSON.parse(String(init?.body ?? '{}')) as { input: string[] };
    const reply = replies.shift() ?? ok(input);
    if (reply.delayMs) {
      await new Promise((resolve, reject) => {
        const t = setTimeout(resolve, reply.delayMs);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(t);
          reject(Object.assign(new Error('aborted'), { name: 'TimeoutError' }));
        });
      });
    }
    if (reply.network) throw new TypeError('fetch failed');
    return new Response(JSON.stringify(reply.body ?? { error: { message: 'failed' } }), { status: reply.status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
});

// ---------- A stand-in for $vectorSearch ----------

type VectorBehaviour = { rows: 'all' | 'none' } | { error: Error & { code?: number } };
let vector: VectorBehaviour = { rows: 'all' };
const realAggregate = Product.aggregate.bind(Product);

before(() => {
  (Product as unknown as { aggregate: unknown }).aggregate = (pipeline: Record<string, unknown>[] = []) => {
    if (!pipeline[0] || !('$vectorSearch' in pipeline[0])) return realAggregate(pipeline as never);
    const run = async () => {
      if ('error' in vector) throw vector.error;
      if (vector.rows === 'none') return [];
      const docs = await Product.find({ status: { $nin: ['draft', 'archived'] } }).select('_id title').lean();
      return docs.map((d, i) => ({ _id: d._id, title: d.title, score: 0.9 - i * 0.01 }));
    };
    const promise = run();
    return Object.assign(promise, { option: () => promise });
  };
});

// ---------- Database ----------

let mongod: MongoMemoryServer;
const tokens: Record<'admin' | 'rahim' | 'nadia', string> = { admin: '', rahim: '', nadia: '' };

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Product.init(), Category.init(), SemanticSearchEvent.init(), SearchFeedback.init()]);
  await Category.create([{ name: 'Shoes', slug: 'shoes' }, { name: 'Laptops', slug: 'laptops' }]);
  await Product.create([
    { title: 'Nike Air Max 270', brand: 'Nike', category: 'shoes', price: 12_000, stock: 5, image: 'https://example.com/a.jpg', shortDescription: 'Running shoes', tags: ['running'] },
    { title: 'ThinkPad E14 Laptop', brand: 'Lenovo', category: 'laptops', price: 75_000, stock: 5, image: 'https://example.com/b.jpg' },
  ]);
  for (const [who, role] of [['admin', 'admin'], ['rahim', 'customer'], ['nadia', 'customer']] as const) {
    await User.create({ name: `${who} Test`, email: `${who}@example.com`, password: 'Secret123', role, phone: '+8801712345678', isEmailVerified: true });
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: 'Secret123' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
});

beforeEach(async () => {
  calls = 0;
  replies = [];
  vector = { rows: 'all' };
  vectorState = 'ready';
  delete process.env.SEARCH_EMPTY_SEMANTIC_FALLBACK;
  delete process.env.SEARCH_ANALYTICS_ENABLED;
  clearQueryEmbeddingCache();
  embeddingBreaker.reset();
  resetSearchRecorder();
  // Query embeddings are cached in MongoDB too: every test starts without them, so OpenAI is really asked.
  await Promise.all([SemanticSearchEvent.deleteMany({}), SearchFeedback.deleteMany({}), mongoose.connection.db!.collection('semanticqueries').deleteMany({})]);
});

after(async () => {
  globalThis.fetch = realFetch;
  await stopSearchRecorder(100);
  await mongoose.disconnect();
  await mongod.stop();
});

const search = (query: Record<string, string | number>, headers: Record<string, string> = {}) =>
  request(app).get('/api/v1/products/semantic-search').set(headers).query(query);
const consent = { 'X-Analytics-Consent': 'granted' };
const feedback = (body: object, token?: string) => {
  const req = request(app).post('/api/v1/search/feedback').set('X-Requested-With', 'XMLHttpRequest');
  if (token) req.set('Authorization', `Bearer ${token}`);
  return req.send(body);
};
const admin = (path: string, token = tokens.admin) => request(app).get(`/api/v1/admin/search-analytics${path}`).set('Authorization', `Bearer ${token}`);

/** Every search answer has the same fields, whatever happened. */
const assertShape = (body: Record<string, unknown>) => {
  for (const field of ['searchId', 'searchMode', 'fallbackUsed', 'message', 'results', 'total', 'search']) assert.ok(field in body, `has ${field}`);
  assert.doesNotMatch(JSON.stringify(body), /sk-test-key|stack|EmbeddingError|openai\.test|MongoServerError/i, 'nothing internal');
};

// ---------- Fallback ----------

describe('fallback to keywords', () => {
  it('1. semantic works: hybrid uses meaning, no fallback', async () => {
    const res = await search({ q: 'running shoes' });
    assert.equal(res.status, 200);
    assertShape(res.body);
    assert.equal(res.body.searchMode, 'hybrid');
    assert.equal(res.body.fallbackUsed, false);
    assert.equal(res.body.fallbackReason, undefined);
    assert.equal(calls, 1);
  });

  it('2. OpenAI timeout: keyword results, reason timeout', async () => {
    replies.push({ status: 200, delayMs: 5000 });
    const started = Date.now();
    const res = await search({ q: 'running shoes' });
    assert.ok(Date.now() - started < 2500, 'doesn’t wait for the slow provider');
    assert.equal(res.status, 200);
    assert.equal(res.body.fallbackUsed, true);
    assert.equal(res.body.searchMode, 'keyword');
    assert.equal(res.body.search.semantic.reason, 'timeout');
    assert.ok(res.body.results.length > 0);
  });

  it('3. OpenAI 429: reason rate_limited', async () => {
    replies.push({ status: 429, body: { error: { message: 'Rate limit reached for sk-test-key' } } });
    const res = await search({ q: 'gaming laptop' });
    assertShape(res.body);
    assert.equal(res.body.fallbackUsed, true);
    assert.equal(res.body.search.semantic.reason, 'rate_limited');
  });

  it('4. OpenAI 5xx and network errors: reason provider_unavailable', async () => {
    replies.push({ status: 503 });
    assert.equal((await search({ q: 'office chair' })).body.search.semantic.reason, 'provider_unavailable');
    replies.push({ status: 0, network: true });
    assert.equal((await search({ q: 'desk lamp' })).body.search.semantic.reason, 'provider_unavailable');
  });

  it('5. vector index missing: reason index_missing, OpenAI not called', async () => {
    vectorState = 'missing';
    const res = await search({ q: 'running shoes', mode: 'semantic' });
    assert.equal(res.status, 200);
    assert.equal(res.body.fallbackUsed, true);
    assert.equal(res.body.search.semantic.reason, 'index_missing');
    assert.equal(calls, 0);
  });

  it('6. vector search fails: reason vector_search_failed; a timeout there is timeout', async () => {
    vector = { error: Object.assign(new Error('PlanExecutor error'), { name: 'MongoServerError', code: 2 }) };
    assert.equal((await search({ q: 'running shoes' })).body.search.semantic.reason, 'vector_search_failed');
    vector = { error: Object.assign(new Error('operation exceeded time limit'), { name: 'MongoServerError', code: 50 }) };
    assert.equal((await search({ q: 'running shoes two' })).body.search.semantic.reason, 'timeout');
  });

  it('7. mode=semantic falls back instead of failing (never 503)', async () => {
    replies.push({ status: 500 });
    const res = await search({ q: 'running shoes', mode: 'semantic' });
    assert.equal(res.status, 200);
    assert.equal(res.body.fallbackUsed, true);
    assert.equal(res.body.searchMode, 'keyword');
    assert.ok(res.body.results.length > 0);
  });

  it('8. an empty semantic result is not a fallback; the policy decides about keyword results', async () => {
    vector = { rows: 'none' };
    const withKeywords = await search({ q: 'Nike Air', mode: 'semantic' });
    assert.equal(withKeywords.body.fallbackUsed, false);
    assert.equal(withKeywords.body.search.emptySemanticFallback, true);
    assert.equal(withKeywords.body.searchMode, 'keyword');
    assert.ok(withKeywords.body.results.length > 0);

    process.env.SEARCH_EMPTY_SEMANTIC_FALLBACK = 'none';
    const none = await search({ q: 'Nike Air Max', mode: 'semantic' });
    assert.equal(none.body.fallbackUsed, false);
    assert.equal(none.body.total, 0);
    assert.equal(none.body.searchMode, 'semantic');
  });

  it('9. keyword mode asked for is never a fallback, and calls nobody', async () => {
    const res = await search({ q: 'running shoes', mode: 'keyword' });
    assert.equal(res.body.fallbackUsed, false);
    assert.equal(res.body.searchMode, 'keyword');
    assert.equal(calls, 0);
  });

  it('10. answers are never cached by browsers (each has its own searchId)', async () => {
    const res = await search({ q: 'running shoes' });
    assert.match(String(res.headers['cache-control']), /no-store/);
  });
});

// ---------- Circuit breaker ----------

describe('circuit breaker', () => {
  it('11. opens after the threshold, then fails fast without calling OpenAI', async () => {
    for (let i = 0; i < 3; i++) {
      replies.push({ status: 500 });
      await search({ q: `failing query ${i}` });
    }
    assert.equal(embeddingBreaker.current(), 'OPEN');
    calls = 0;
    const res = await search({ q: 'another query' });
    assert.equal(calls, 0, 'no call while open');
    assert.equal(res.body.fallbackUsed, true);
    assert.equal(res.body.search.semantic.reason, 'circuit_open');
  });

  it('12. half open after the reset time: one test call, success closes it, failure opens it again', () => {
    let now = 1_000_000;
    const changes: string[] = [];
    const breaker = new CircuitBreaker(() => ({ threshold: 2, resetMs: 1000, halfOpenRequests: 1 }), () => now, (from, to) => changes.push(`${from}>${to}`));
    for (let i = 0; i < 2; i++) {
      assert.equal(breaker.allow(), true);
      breaker.record('failure');
    }
    assert.equal(breaker.current(), 'OPEN');
    assert.equal(breaker.allow(), false);
    now += 1000;
    assert.equal(breaker.current(), 'HALF_OPEN');
    assert.equal(breaker.allow(), true, 'the test call');
    assert.equal(breaker.allow(), false, 'only one at a time');
    breaker.record('failure');
    assert.equal(breaker.current(), 'OPEN', 'a failed test opens it again');
    now += 1000;
    assert.equal(breaker.allow(), true);
    breaker.record('success');
    assert.equal(breaker.current(), 'CLOSED');
    assert.deepEqual(changes, ['CLOSED>OPEN', 'OPEN>HALF_OPEN', 'HALF_OPEN>OPEN', 'OPEN>HALF_OPEN', 'HALF_OPEN>CLOSED']);
  });

  it('13. refused input and cancelled searches don’t count as failures', async () => {
    replies.push({ status: 400, body: { error: { message: 'bad input' } } });
    await assert.rejects(embedTexts(['x']), { code: 'INVALID_INPUT' });
    assert.equal(embeddingBreaker.snapshot().consecutiveFailures, 0);
    const controller = new AbortController();
    replies.push({ status: 200, delayMs: 2000 });
    const pending = embedTexts(['y'], { signal: controller.signal });
    controller.abort();
    await assert.rejects(pending, { code: 'CANCELLED' });
    assert.equal(embeddingBreaker.snapshot().consecutiveFailures, 0);
  });
});

// ---------- Retries ----------

describe('retries', () => {
  it('14. retries 5xx with backoff, never a 400 or 401', async () => {
    replies.push({ status: 500 });
    await embedTexts(['retry me'], { maxRetries: 1 });
    assert.equal(calls, 2);
    calls = 0;
    replies.push({ status: 401 });
    await assert.rejects(embedTexts(['x'], { maxRetries: 3 }), { code: 'AUTH_FAILED' });
    assert.equal(calls, 1);
    calls = 0;
    replies.push({ status: 400 });
    await assert.rejects(embedTexts(['x'], { maxRetries: 3 }), { code: 'INVALID_INPUT' });
    assert.equal(calls, 1);
  });

  it('maps every error to a fallback reason', () => {
    assert.equal(fallbackReasonOf(new EmbeddingError('CIRCUIT_OPEN', 'x')), 'circuit_open');
    assert.equal(fallbackReasonOf(new EmbeddingError('RATE_LIMITED', 'x', { status: 429 })), 'rate_limited');
    assert.equal(fallbackReasonOf(new EmbeddingError('RATE_LIMITED', 'x')), 'busy');
    assert.equal(fallbackReasonOf(new EmbeddingError('API_ERROR', 'x', { status: 502 })), 'provider_unavailable');
    assert.equal(fallbackReasonOf(new EmbeddingError('AUTH_FAILED', 'x', { status: 401 })), 'embedding_failed');
  });
});

// ---------- Analytics events ----------

describe('search events', () => {
  it('15. one event per first page, with mode, fallback and latencies; text only with consent', async () => {
    replies.push({ status: 503 });
    const fell = await search({ q: 'running shoes' }, consent);
    await search({ q: 'gaming laptop' });
    const second = await search({ q: 'gaming laptop', page: 2 });
    assert.equal(typeof fell.body.searchId, 'string');
    assert.equal(second.body.searchId, null, 'later pages are the same search');
    await flushSearchEvents();
    const events = await SemanticSearchEvent.find().sort({ at: 1 }).lean();
    assert.equal(events.length, 2);
    const [a, b] = events;
    assert.equal(a.searchId, fell.body.searchId);
    assert.equal(a.fallbackUsed, true);
    assert.equal(a.fallbackReason, 'provider_unavailable');
    assert.equal(a.searchMode, 'keyword');
    assert.equal(a.query, 'running shoes');
    assert.equal(typeof a.keywordSearchLatencyMs, 'number');
    assert.equal(b.semanticUsed, true);
    assert.equal(b.query, null, 'no consent: no text');
    assert.equal(typeof b.embeddingLatencyMs, 'number');
    assert.equal(typeof b.vectorSearchLatencyMs, 'number');
  });

  it('16. personal-looking queries are never stored, and analytics can be turned off', async () => {
    await search({ q: 'me@example.com' }, consent);
    await flushSearchEvents();
    assert.equal((await SemanticSearchEvent.findOne().lean())?.query, null);

    process.env.SEARCH_ANALYTICS_ENABLED = 'false';
    const res = await search({ q: 'running shoes' });
    assert.equal(res.status, 200);
    assert.equal(res.body.searchId, null);
  });

  it('17. a failing analytics write never breaks or slows a search, and is tried again', async () => {
    const insertMany = mock.method(SemanticSearchEvent, 'insertMany', async () => {
      throw new Error('database down');
    });
    const res = await search({ q: 'running shoes' });
    assert.equal(res.status, 200, 'the search still works');
    await flushSearchEvents();
    insertMany.mock.restore();
    await flushSearchEvents();
    assert.equal(await SemanticSearchEvent.countDocuments({ searchId: res.body.searchId }), 1, 'kept and written later');
  });
});

// ---------- Feedback ----------

describe('POST /api/v1/search/feedback', () => {
  it('a guest gives feedback; sending again updates it (no duplicate)', async () => {
    const { body } = await search({ q: 'running shoes' }, consent);
    const first = await feedback({ searchId: body.searchId, rating: 'negative', reason: 'not_found' });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.updated, false);
    const again = await feedback({ searchId: body.searchId, rating: 'positive', reason: 'found_it' });
    assert.equal(again.status, 200);
    assert.equal(again.body.updated, true);
    assert.equal(await SearchFeedback.countDocuments({ searchId: body.searchId }), 1);
    await flushSearchEvents();
    assert.equal((await SemanticSearchEvent.findOne({ searchId: body.searchId }).lean())?.feedback, 'positive');
  });

  it('validates the body and cleans the comment', async () => {
    const { body } = await search({ q: 'running shoes' });
    for (const bad of [{}, { searchId: 'nope', rating: 'positive' }, { searchId: body.searchId, rating: 'meh' }, { searchId: body.searchId, rating: 'positive', reason: 'not_found' }, { searchId: body.searchId, rating: 'positive', $where: 1 }]) {
      assert.equal((await feedback(bad)).status, 400, JSON.stringify(bad));
    }
    const res = await feedback({ searchId: body.searchId, rating: 'negative', comment: '<script>alert(1)</script>Wanted red ones, mail me at a@b.com or 01712345678' });
    assert.equal(res.status, 201);
    const stored = await SearchFeedback.findOne({ searchId: body.searchId }).lean();
    assert.doesNotMatch(String(stored?.comment), /script|a@b\.com|01712345678/);
    assert.match(String(stored?.comment), /Wanted red ones/);
    assert.equal(cleanComment('   '), null);
  });

  it('an unknown search, or someone else’s signed-in search, is not found', async () => {
    assert.equal((await feedback({ searchId: crypto.randomUUID(), rating: 'positive' })).status, 404);
    const mine = await search({ q: 'running shoes' }, { Authorization: `Bearer ${tokens.rahim}` });
    assert.equal((await feedback({ searchId: mine.body.searchId, rating: 'positive' }, tokens.nadia)).status, 404);
    assert.equal((await feedback({ searchId: mine.body.searchId, rating: 'positive' })).status, 404, 'nor a guest');
    assert.equal((await feedback({ searchId: mine.body.searchId, rating: 'positive' }, tokens.rahim)).status, 201);
  });

  it('needs the CSRF header', async () => {
    const res = await request(app).post('/api/v1/search/feedback').send({ searchId: crypto.randomUUID(), rating: 'positive' });
    assert.equal(res.status, 403);
  });
});

// ---------- Admin analytics ----------

describe('GET /api/v1/admin/search-analytics/*', () => {
  const PATHS = ['/overview', '/trends', '/popular-queries', '/failed-searches', '/feedback', '/fallback-stats'];

  it('admins only', async () => {
    for (const path of PATHS) {
      assert.equal((await request(app).get(`/api/v1/admin/search-analytics${path}`)).status, 401, path);
      assert.equal((await admin(path, tokens.rahim)).status, 403, path);
    }
  });

  it('an empty period: zeros and null rates, never a division by zero', async () => {
    const res = await admin('/overview?range=24h');
    assert.equal(res.status, 200);
    assert.equal(res.body.searches.total, 0);
    assert.equal(res.body.rates.fallback, null);
    assert.equal(res.body.feedback.satisfaction, null);
    assert.equal(res.body.latency.avgResponseMs, null);
    assert.equal(rate(0, 0), null);
    assert.equal(rate(1, 3), 33.3);
  });

  it('figures come from the stored events; satisfaction is over feedback, not searches', async () => {
    const base = { normalizedQuery: null, query: null, owner: null, signedIn: false, requestedMode: 'hybrid' as const, errorStage: null, emptySemanticFallback: false, embeddingLatencyMs: 100, vectorSearchLatencyMs: 50, keywordSearchLatencyMs: 20, cached: false, embeddingCached: false };
    const ids = [
      recordSearchEvent({ ...base, query: 'shoes', normalizedQuery: 'shoes', searchMode: 'hybrid', semanticUsed: true, fallbackUsed: false, fallbackReason: null, resultCount: 5, responseTimeMs: 200 })!,
      recordSearchEvent({ ...base, query: 'shoes', normalizedQuery: 'shoes', searchMode: 'hybrid', semanticUsed: true, fallbackUsed: false, fallbackReason: null, resultCount: 0, responseTimeMs: 400 })!,
      recordSearchEvent({ ...base, query: 'laptop', normalizedQuery: 'laptop', searchMode: 'keyword', semanticUsed: false, fallbackUsed: true, fallbackReason: 'timeout', resultCount: 3, responseTimeMs: 3000, embeddingLatencyMs: null, vectorSearchLatencyMs: null })!,
      recordSearchEvent({ ...base, requestedMode: 'keyword', searchMode: 'keyword', semanticUsed: false, fallbackUsed: false, fallbackReason: null, resultCount: 2, responseTimeMs: 100, embeddingLatencyMs: null, vectorSearchLatencyMs: null })!,
    ];
    await flushSearchEvents();
    assert.equal((await feedback({ searchId: ids[0], rating: 'positive' })).status, 201);
    assert.equal((await feedback({ searchId: ids[1], rating: 'negative', reason: 'not_found' })).status, 201);
    assert.equal((await feedback({ searchId: ids[2], rating: 'positive' })).status, 201);

    const o = (await admin('/overview?range=7d')).body;
    assert.equal(o.searches.total, 4);
    assert.equal(o.searches.semantic, 2);
    assert.equal(o.searches.fallback, 1);
    assert.equal(o.searches.keywordRequested, 1);
    assert.equal(o.searches.zeroResults, 1);
    assert.equal(o.searches.uniqueQueries, 2);
    assert.equal(o.rates.fallback, 25);
    assert.equal(o.rates.zeroResults, 25);
    assert.equal(o.latency.avgResponseMs, 925);
    assert.equal(o.latency.avgSemanticMs, 150);
    assert.equal(o.feedback.total, 3);
    assert.equal(o.feedback.satisfaction, 66.7, '2 positive of 3 answers, not of 4 searches');
    assert.equal(o.feedback.responseRate, 75);

    const trends = (await admin('/trends?range=7d')).body;
    assert.equal(trends.points.length, 7, 'one point per day, empty days included');
    assert.equal(trends.points.reduce((n: number, p: { searches: number }) => n + p.searches, 0), 4);

    const popular = (await admin('/popular-queries?range=7d')).body;
    assert.equal(popular.queries[0].query, 'shoes');
    assert.equal(popular.queries[0].searches, 2);
    assert.equal(popular.hiddenSearches, 1);

    const zero = (await admin('/failed-searches?range=7d&kind=zero_results')).body;
    assert.deepEqual(zero.queries.map((q: { query: string }) => q.query), ['shoes']);
    const slow = (await admin('/failed-searches?range=7d&kind=slow')).body;
    assert.deepEqual(slow.queries.map((q: { query: string }) => q.query), ['laptop']);

    const fb = (await admin('/feedback?range=7d&rating=negative')).body;
    assert.equal(fb.summary.total, 3);
    assert.equal(fb.entries.length, 1);
    assert.equal(fb.entries[0].reason, 'not_found');

    const fallbackStats = (await admin('/fallback-stats?range=7d')).body;
    assert.deepEqual(fallbackStats.reasons, [{ reason: 'timeout', count: 1, share: 100 }]);
    assert.equal(fallbackStats.circuit.state, 'CLOSED');
  });

  it('validates the period', async () => {
    assert.equal((await admin('/overview?range=1y')).status, 400);
    assert.equal((await admin('/overview?range=custom&from=2026-01-01')).status, 400);
    assert.equal((await admin('/overview?range=7d&from=2026-01-01')).status, 400);
    assert.equal((await admin('/overview?range=custom&from=2026-02-01&to=2026-01-01')).status, 400);
    assert.equal((await admin('/failed-searches?kind=bad')).status, 400);
  });

  it('periods and buckets: hourly for 24h, Bangladesh days otherwise', () => {
    const now = Date.parse('2026-06-10T12:30:00Z');
    const day = windowOf({ range: '24h' }, now);
    assert.equal(day.unit, 'hour');
    assert.equal(bucketsOf(day).length, 25);
    const week = windowOf({ range: '7d' }, now);
    assert.equal(week.unit, 'day');
    assert.equal(bucketsOf(week).length, 7);
    const custom = windowOf({ range: 'custom', from: '2026-06-01', to: '2026-06-03' }, now);
    assert.equal(custom.from.toISOString(), '2026-05-31T18:00:00.000Z');
    assert.equal(bucketsOf(custom).length, 3);
  });
});
