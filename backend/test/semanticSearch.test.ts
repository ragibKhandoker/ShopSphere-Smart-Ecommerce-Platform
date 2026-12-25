// Semantic product search (docs/SEMANTIC_SEARCH.md): the embedding service, keeping product embeddings in step, the
// search API's validation, filters, pages, fallbacks and limits, and the ranking.
//
//   npm test
//
// In-memory MongoDB, which has no Atlas Vector Search: searches there fall back to keywords and say why (not_atlas),
// exactly what a shop without the index sees. The $vectorSearch pipeline itself is checked as data. OpenAI is never
// called: fetch is replaced for its address.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
process.env.OPENAI_API_KEY = 'sk-test-key';
process.env.OPENAI_BASE_URL = 'http://openai.test/v1';
process.env.OPENAI_EMBEDDING_DIMENSIONS = '64';
process.env.OPENAI_EMBEDDING_MAX_RETRIES = '1';
process.env.SEMANTIC_EMBEDDING_WORKER = 'off';
process.env.SEMANTIC_RESULT_CACHE_SECONDS = '0';
process.env.SEMANTIC_SEARCH_RATE_LIMIT = '10000';

const { default: app } = await import('../src/app.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { embedTexts } = await import('../src/services/semanticSearch/embeddings.ts');
const { EmbeddingError } = await import('../src/services/semanticSearch/types.ts');
const { embeddingHash, productText } = await import('../src/services/semanticSearch/productText.ts');
const { loadCategoryTree } = await import('../src/services/categoryTree.ts');
const { processEmbeddingBatch, retryFailedEmbeddings, markEmbeddingsStale } = await import('../src/services/semanticSearch/embeddingJobs.ts');
const { fuseRankings, vectorPipeline, vectorFilter } = await import('../src/services/semanticSearch/hybridSearch.ts');
const { readQueryHints } = await import('../src/services/semanticSearch/queryHints.ts');
const { clearQueryEmbeddingCache } = await import('../src/services/semanticSearch/queryEmbeddings.ts');

// ---------- A fake OpenAI ----------

type Reply = { status: number; body?: unknown; headers?: Record<string, string> };
const realFetch = globalThis.fetch;
let calls: { input: string[]; auth: string | null }[] = [];
let replies: (Reply | ((input: string[]) => Reply))[] = [];

/** A stable vector per text, so the same text always gets the same embedding. */
const vectorOf = (text: string, size = 64) => {
  const hash = crypto.createHash('sha512').update(text).digest();
  return Array.from({ length: size }, (_, i) => hash[i] / 255);
};
const success = (input: string[], size = 64): Reply => ({
  status: 200,
  body: { data: input.map((t, index) => ({ index, embedding: vectorOf(t, size) })), model: 'text-embedding-3-small', usage: { prompt_tokens: input.length * 10 } },
});

before(() => {
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url instanceof Request ? url.url : url);
    if (!href.startsWith('http://openai.test/')) return realFetch(url, init);
    const body = JSON.parse(String(init?.body ?? '{}')) as { input: string[] };
    calls.push({ input: body.input, auth: new Headers(init?.headers).get('authorization') });
    const next = replies.shift() ?? success;
    const reply = typeof next === 'function' ? next(body.input) : next;
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status, headers: { 'content-type': 'application/json', ...reply.headers } });
  }) as typeof fetch;
});

beforeEach(() => {
  calls = [];
  replies = [];
  clearQueryEmbeddingCache();
});

// ---------- Database ----------

let mongod: MongoMemoryServer;
const ids: Record<string, string> = {};

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Product.init(), Category.init()]);
  const fashion = await Category.create({ name: 'Fashion', slug: 'fashion' });
  await Category.create([
    { name: 'Shoes', slug: 'shoes', parentId: fashion._id },
    { name: 'Laptops', slug: 'laptops' },
    { name: 'Furniture', slug: 'furniture' },
  ]);
  const product = (title: string, brand: string, category: string, extra: Record<string, unknown> = {}) => ({
    title, brand, category, price: 5000, stock: 5, image: 'https://example.com/p.jpg', ...extra,
  });
  const made = await Product.create([
    product('Nike Air Max 270', 'Nike', 'shoes', { shortDescription: 'Comfortable running shoes with air cushioning.', tags: ['running', 'sneakers'], price: 12_000 }),
    product('Adidas Ultraboost', 'Adidas', 'shoes', { shortDescription: 'Long distance running shoes', price: 15_000, stock: 0 }),
    product('Walking Sandals', 'Bata', 'shoes', { price: 1500 }),
    product('ThinkPad E14 Laptop', 'Lenovo', 'laptops', { description: 'A laptop for programming with a great keyboard.', price: 75_000 }),
    product('MacBook Air', 'Apple', 'laptops', { price: 140_000, availability: 'coming_soon' }),
    product('Ergonomic Office Chair', 'Hatil', 'furniture', { highlights: ['Lumbar support'], price: 18_000 }),
    product('Draft Running Shoe', 'Nike', 'shoes', { status: 'draft' }),
    ...Array.from({ length: 14 }, (_, i) => product(`Running Sock ${i + 1}`, 'Puma', 'shoes', { price: 300 + i })),
  ]);
  for (const p of made) ids[String(p.title)] = String(p._id);
});

after(async () => {
  globalThis.fetch = realFetch;
  await mongoose.disconnect();
  await mongod.stop();
});

const search = (query: Record<string, string | number | boolean>) => request(app).get('/api/v1/products/semantic-search').query(query);

/** Reads a product's sync fields, which the model never loads by itself. */
const syncOf = async (id: string) => {
  const doc = await mongoose.connection.db!.collection('products').findOne({ _id: new mongoose.Types.ObjectId(id) });
  return { sync: (doc?.embeddingSync ?? {}) as Record<string, unknown>, embedding: doc?.embedding as number[] | undefined };
};

// ---------- The embedding service ----------

describe('embedding service', () => {
  afterEach(() => {
    delete process.env.OPENAI_EMBEDDING_BATCH_SIZE;
  });

  it('embeds in batches, in order, and sends a repeated text once', async () => {
    process.env.OPENAI_EMBEDDING_BATCH_SIZE = '2';
    const { embeddings, promptTokens } = await embedTexts(['red shoes', 'blue laptop', 'red shoes', 'green chair']);
    assert.equal(calls.length, 2, 'three distinct texts in batches of two');
    assert.deepEqual(calls.flatMap((c) => c.input), ['red shoes', 'blue laptop', 'green chair']);
    assert.deepEqual(embeddings[0], vectorOf('red shoes'));
    assert.deepEqual(embeddings[2], embeddings[0]);
    assert.deepEqual(embeddings[3], vectorOf('green chair'));
    assert.equal(promptTokens, 30);
    assert.equal(calls[0].auth, 'Bearer sk-test-key');
  });

  it('refuses an answer of the wrong size, count or content', async () => {
    replies.push((input) => success(input, 4));
    await assert.rejects(embedTexts(['x']), (err: InstanceType<typeof EmbeddingError>) => err.code === 'BAD_RESPONSE' && /dimensions/i.test(err.message));
    replies.push({ status: 200, body: { data: [] } });
    await assert.rejects(embedTexts(['x']), { code: 'BAD_RESPONSE' });
    replies.push({ status: 200, body: { data: [{ index: 0, embedding: ['a'] }] } });
    await assert.rejects(embedTexts(['x']), { code: 'BAD_RESPONSE' });
  });

  it('tries again after 429, and gives up with RATE_LIMITED after the last try', async () => {
    replies.push({ status: 429, body: { error: { message: 'slow down' } } });
    const { embeddings } = await embedTexts(['retry me']);
    assert.equal(calls.length, 2);
    assert.deepEqual(embeddings[0], vectorOf('retry me'));

    replies.push({ status: 429, body: { error: { message: 'slow down' } } }, { status: 429, body: { error: { message: 'still' } } });
    await assert.rejects(embedTexts(['too much']), { code: 'RATE_LIMITED', retryable: true });
  });

  it('never retries a refused key, and never puts the key in the error', async () => {
    replies.push({ status: 401, body: { error: { message: 'Incorrect API key provided' } } });
    await assert.rejects(embedTexts(['x']), (err: Error & { code?: string }) => err.code === 'AUTH_FAILED' && !err.message.includes('sk-test-key'));
    assert.equal(calls.length, 1);
  });

  it('needs a key and some text', async () => {
    const key = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    await assert.rejects(embedTexts(['x']), { code: 'NOT_CONFIGURED' });
    process.env.OPENAI_API_KEY = key;
    await assert.rejects(embedTexts(['   ']), { code: 'INVALID_INPUT' });
    assert.equal(calls.length, 0);
  });
});

// ---------- Product text ----------

describe('product text', () => {
  it('holds the name, brand, category path and descriptions, never the price or stock', async () => {
    const tree = await loadCategoryTree();
    const text = productText(
      { title: 'Nike Air Max 270', brand: 'Nike', category: 'shoes', shortDescription: '<p>Comfortable <b>running</b> shoes</p>', tags: ['running'], highlights: ['Air unit'] },
      tree,
    );
    assert.match(text, /Product: Nike Air Max 270/);
    assert.match(text, /Brand: Nike/);
    assert.match(text, /Category: Fashion > Shoes/);
    assert.match(text, /Summary: Comfortable running shoes/);
    assert.doesNotMatch(text, /<|price|stock/i);
    assert.equal(embeddingHash(text, 'm'), embeddingHash(text, 'm'));
    assert.notEqual(embeddingHash(text, 'm'), embeddingHash(text, 'other-model'));
  });
});

// ---------- Keeping embeddings in step ----------

describe('embedding sync', () => {
  it('a new product waits for its embedding, and the worker stores it', async () => {
    assert.equal((await syncOf(ids['Nike Air Max 270'])).sync.stale, true);
    let round;
    do round = await processEmbeddingBatch(50);
    while (round.claimed > 0);
    const { sync, embedding } = await syncOf(ids['Nike Air Max 270']);
    assert.equal(sync.stale, false);
    assert.equal(sync.model, 'text-embedding-3-small');
    assert.equal(embedding?.length, 64);
    assert.equal(sync.lockToken, undefined);
  });

  it('a stock or price change keeps the embedding; a new name makes a new one', async () => {
    const id = ids['Walking Sandals'];
    const product = (await Product.findById(id))!;
    product.set({ stock: 99, price: 1700 });
    await product.save();
    assert.equal((await syncOf(id)).sync.stale, false, 'stock and price are not in the text');

    product.set({ title: 'Comfort Walking Sandals' });
    await product.save();
    assert.equal((await syncOf(id)).sync.stale, true);
    const before = (await syncOf(id)).embedding;
    calls = [];
    await processEmbeddingBatch(50);
    assert.equal(calls.length, 1);
    assert.match(calls[0].input[0], /Comfort Walking Sandals/);
    const { sync, embedding } = await syncOf(id);
    assert.equal(sync.stale, false);
    assert.notDeepEqual(embedding, before);
  });

  it('marked stale without a real change: no call to OpenAI', async () => {
    await markEmbeddingsStale({ _id: new mongoose.Types.ObjectId(ids['Ergonomic Office Chair']) });
    const round = await processEmbeddingBatch(50);
    assert.equal(round.unchanged, 1);
    assert.equal(calls.length, 0);
    assert.equal((await syncOf(ids['Ergonomic Office Chair'])).sync.stale, false);
  });

  it('a failure is tried again later, and gives up after the most tries until retried', async () => {
    process.env.SEMANTIC_EMBEDDING_MAX_ATTEMPTS = '2';
    const id = ids['MacBook Air'];
    const product = (await Product.findById(id))!;
    product.set({ description: 'Thin and light laptop' });
    await product.save();

    replies.push({ status: 500, body: { error: { message: 'boom' } } }, { status: 500, body: { error: { message: 'boom' } } });
    const round = await processEmbeddingBatch(50);
    assert.equal(round.failed, 1);
    let { sync } = await syncOf(id);
    assert.equal(sync.attempts, 1);
    assert.equal(sync.stale, true);
    assert.ok((sync.retryAt as Date) > new Date(), 'waits before the next try');
    assert.match(String(sync.lastError), /API_ERROR/);

    // Due again now: the second failure is the last try.
    await mongoose.connection.db!.collection('products').updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { 'embeddingSync.retryAt': new Date(0) } });
    replies.push({ status: 500 }, { status: 500 });
    await processEmbeddingBatch(50);
    ({ sync } = await syncOf(id));
    assert.equal(sync.gaveUp, true);
    assert.equal((await processEmbeddingBatch(50)).claimed, 0, 'not taken again by itself');

    assert.equal(await retryFailedEmbeddings(), 1);
    await processEmbeddingBatch(50);
    ({ sync } = await syncOf(id));
    assert.equal(sync.stale, false);
    assert.equal(sync.gaveUp, false);
    delete process.env.SEMANTIC_EMBEDDING_MAX_ATTEMPTS;
  });

  it('a deleted product takes its embedding with it and is never found', async () => {
    const extra = await Product.create({ title: 'Vanishing Boots', brand: 'Gone', category: 'shoes', price: 100, stock: 1, image: 'https://example.com/v.jpg' });
    await processEmbeddingBatch(50);
    await Product.deleteOne({ _id: extra._id });
    assert.equal(await mongoose.connection.db!.collection('products').countDocuments({ _id: extra._id }), 0);
    const res = await search({ q: 'Vanishing Boots' });
    assert.equal(res.status, 200);
    assert.equal(res.body.results.length, 0);
  });
});

// ---------- The API ----------

describe('GET /api/v1/products/semantic-search', () => {
  it('refuses empty, short and invalid queries with the standard error', async () => {
    const invalid: Record<string, string | number>[] = [{}, { q: '' }, { q: ' a ' }, { q: 'shoes', mode: 'magic' }, { q: 'shoes', minPrice: 'cheap' }, { q: 'shoes', minPrice: 500, maxPrice: 100 }, { q: 'shoes', limit: 0 }, { q: 'shoes', hack: 1 }];
    for (const query of invalid) {
      const res = await search(query);
      assert.equal(res.status, 400, JSON.stringify(query));
      assert.equal(res.body.code, 'INVALID_QUERY');
      assert.ok(Object.keys(res.body.errors).length);
      assert.doesNotMatch(JSON.stringify(res.body), /ZodError|stack/);
    }
  });

  it('without a vector index: hybrid and semantic both answer with keywords and say why (no 503)', async () => {
    const res = await search({ q: 'running shoes' });
    assert.equal(res.status, 200);
    assert.equal(res.body.search.mode, 'keyword');
    assert.deepEqual(res.body.search.semantic, { used: false, reason: 'not_atlas' });
    assert.equal(res.body.fallbackUsed, true);
    assert.equal(res.body.searchMode, 'keyword');
    assert.equal(typeof res.body.fallbackReason, 'string');
    assert.equal(calls.length, 0, 'no query embedding is made when it can’t be searched');

    const strict = await search({ q: 'running shoes', mode: 'semantic' });
    assert.equal(strict.status, 200);
    assert.equal(strict.body.fallbackUsed, true);
    assert.equal(strict.body.searchMode, 'keyword');
    assert.ok(strict.body.results.length > 0, 'keyword results instead of an error');
  });

  it('never sends embeddings, and only products in the shop', async () => {
    const res = await search({ q: 'shoe', limit: 48 });
    const text = JSON.stringify(res.body);
    assert.doesNotMatch(text, /embedding/i);
    assert.ok(!res.body.results.some((r: { product: { title: string } }) => r.product.title === 'Draft Running Shoe'));
    for (const r of res.body.results) {
      assert.ok(r.score.relevance > 0 && r.score.relevance <= 1);
      assert.ok(Array.isArray(r.score.matchedBy));
    }
  });

  it('filters by category, brand, price and stock, and reads a price from the words', async () => {
    const titles = async (query: Record<string, string | number | boolean>) =>
      (await search({ limit: 48, ...query })).body.results.map((r: { product: { title: string } }) => r.product.title) as string[];

    assert.deepEqual(await titles({ q: 'running', brand: 'nike' }), ['Nike Air Max 270']);
    assert.ok((await titles({ q: 'running', category: 'fashion' })).includes('Nike Air Max 270'), 'a category includes its sub-categories');
    assert.deepEqual(await titles({ q: 'running', category: 'laptops' }), []);
    assert.ok(!(await titles({ q: 'Ultraboost', inStock: true })).includes('Adidas Ultraboost'), 'out of stock');
    assert.ok((await titles({ q: 'running', maxPrice: 400 })).every((t) => t.startsWith('Running Sock')));

    const words = await search({ q: 'running under 400 taka', limit: 48 });
    assert.deepEqual(words.body.hints, { maxPrice: 400 });
    assert.equal(words.body.filters.maxPrice, 400);
    assert.ok(words.body.results.every((r: { product: { price: number } }) => r.product.price <= 400));

    const off = await search({ q: 'running under 400 taka', hints: false, limit: 48 });
    assert.deepEqual(off.body.hints, {});
    assert.equal(off.body.filters.maxPrice, undefined);
  });

  it('pages through the ranking', async () => {
    const first = await search({ q: 'running sock', limit: 5 });
    const second = await search({ q: 'running sock', limit: 5, page: 2 });
    assert.equal(first.body.total, 14);
    assert.equal(first.body.pages, 3);
    assert.equal(first.body.results.length, 5);
    assert.equal(second.body.page, 2);
    const seen = new Set(first.body.results.map((r: { product: { id: string } }) => r.product.id));
    assert.ok(second.body.results.every((r: { product: { id: string } }) => !seen.has(r.product.id)), 'no product on two pages');
    const past = await search({ q: 'running sock', limit: 5, page: 9 });
    assert.equal(past.body.results.length, 0);
    assert.equal(past.body.total, 14);
  });

  it('finds nothing for nonsense, with an empty list', async () => {
    const res = await search({ q: 'qwxzv plmkj' });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.results, []);
    assert.equal(res.body.total, 0);
  });

  it('suggestions: nothing for a letter, products for more', async () => {
    const short = await request(app).get('/api/v1/products/semantic-search/suggestions').query({ q: 'n' });
    assert.deepEqual(short.body, { success: true, queries: [], products: [], semantic: false });
    const res = await request(app).get('/api/v1/products/semantic-search/suggestions').query({ q: 'nike' });
    assert.equal(res.status, 200);
    assert.ok(res.body.products.some((p: { title: string }) => p.title === 'Nike Air Max 270'));
  });

  it('status says whether Smart search can be offered', async () => {
    const res = await request(app).get('/api/v1/products/semantic-search/status');
    assert.deepEqual(res.body, { success: true, available: false, reason: 'not_atlas', keywordEngine: 'regex' });
  });

  it('is rate limited per IP', async () => {
    process.env.SEMANTIC_SEARCH_RATE_LIMIT = '1';
    const first = await search({ q: 'shoes' });
    const second = await search({ q: 'shoes' });
    assert.ok([first.status, second.status].includes(429));
    const limited = first.status === 429 ? first : second;
    assert.equal(limited.body.code, 'RATE_LIMITED');
    process.env.SEMANTIC_SEARCH_RATE_LIMIT = '10000';
  });
});

// ---------- Ranking and the vector pipeline ----------

describe('ranking', () => {
  const row = (id: string, title: string, score: number) => ({ _id: new mongoose.Types.ObjectId(id.padStart(24, '0')), title, score });

  it('Reciprocal Rank Fusion: found by both first, exact names on top', () => {
    const semantic = [row('1', 'Trail runner', 0.9), row('2', 'Road runner', 0.85), row('3', 'Comfort shoe', 0.8)];
    const keyword = [row('3', 'Comfort shoe', 12), row('4', 'Comfortable shoes for walking', 9)];
    const ranked = fuseRankings(semantic, keyword, 'comfortable shoes for walking');
    assert.equal(ranked[0].id, '4'.padStart(24, '0'), 'the exact name wins');
    assert.equal(ranked[0].exactName, true);
    assert.equal(ranked[1].id, '3'.padStart(24, '0'), 'found by both');
    assert.deepEqual(ranked[1].matchedBy, ['semantic', 'keyword']);
    assert.equal(ranked[1].semantic, 0.8);
    assert.equal(ranked[1].keyword, 12);
  });

  it('filters inside $vectorSearch, with a minimum similarity', () => {
    process.env.SEMANTIC_MIN_SCORE = '0.7';
    const filters = {
      applied: { minPrice: 100, maxPrice: 900, inStock: true },
      categoryIds: [new mongoose.Types.ObjectId()],
      brands: ['Nike'],
    };
    const [stage, , match] = vectorPipeline([0.1, 0.2], filters, 50) as unknown as [{ $vectorSearch: Record<string, unknown> }, unknown, { $match: { score: { $gte: number } } }];
    assert.equal(stage.$vectorSearch.path, 'embedding');
    assert.equal(stage.$vectorSearch.limit, 50);
    assert.ok(Number(stage.$vectorSearch.numCandidates) >= 50 * 10);
    assert.deepEqual(stage.$vectorSearch.filter, vectorFilter(filters));
    const conditions = JSON.stringify(stage.$vectorSearch.filter);
    for (const field of ['isActive', 'status', 'visibility', 'categoryId', 'brand', 'price', 'stock', 'availability']) assert.match(conditions, new RegExp(field));
    assert.equal(match.$match.score.$gte, 0.7);
    delete process.env.SEMANTIC_MIN_SCORE;
  });

  it('reads prices said in words, and leaves other currencies alone', () => {
    assert.deepEqual(readQueryHints('laptop for programming under 80,000 taka'), { text: 'laptop for programming', hints: { maxPrice: 80_000 } });
    assert.deepEqual(readQueryHints('phones between 20k and 40k').hints, { minPrice: 20_000, maxPrice: 40_000 });
    assert.deepEqual(readQueryHints('bag under 50 euro').hints, {});
    assert.deepEqual(readQueryHints('iphone 15 pro'), { text: 'iphone 15 pro', hints: {} });
  });
});
