# Semantic product search ("Smart search")

Shoppers can describe what they need in their own words: "comfortable shoes for walking", "laptop for programming
under 80,000 taka", "gift for someone who loves photography". The shop finds products by what the query **means**, then
combines that with the normal keyword search, so exact product names still come first.

Without an OpenAI key, or without the Atlas indexes, nothing breaks: the search works with keywords only, and the API
says why (`search.semantic.reason`). Products are never compared in the server's memory. Without Atlas Vector Search,
meaning is simply not used.

## Setting it up

1. **OpenAI key.** In `backend/.env`:
   ```
   OPENAI_API_KEY=sk-...
   OPENAI_EMBEDDING_MODEL=text-embedding-3-small
   ```
   The key stays on the server. The browser only calls `/api/v1/products/semantic-search`. Never commit a real key.
2. **Atlas indexes** (MongoDB Atlas, any tier including the free M0; needs MongoDB 7.0+, this cluster is 8.0):
   ```
   cd backend
   npm run search:indexes
   ```
   This creates `product_embedding_index` (vector) and `product_text_index` (full text) on `products`. Atlas builds
   them in the background, usually within a minute or two.
3. **First embeddings:**
   ```
   npm run embeddings:sync
   npm run embeddings:status
   ```
   The API server also does this by itself in the background (on start, and within seconds of every product edit).
   The script only lets you see right away that it works.
4. Restart the backend. The start-up banner shows `Smart search: on (text-embedding-3-small, 1536 dimensions)`, and
   warns if an index is missing. The ✦ AI switch then appears in the header's search box.

You can also create the indexes by hand in Atlas (Atlas Search > Create Search Index > JSON Editor) with the
definitions below.

### Vector index: `product_embedding_index` (type: Vector Search)

```json
{
  "fields": [
    { "type": "vector", "path": "embedding", "numDimensions": 1536, "similarity": "cosine" },
    { "type": "filter", "path": "isActive" },
    { "type": "filter", "path": "status" },
    { "type": "filter", "path": "visibility" },
    { "type": "filter", "path": "availability" },
    { "type": "filter", "path": "categoryId" },
    { "type": "filter", "path": "brand" },
    { "type": "filter", "path": "price" },
    { "type": "filter", "path": "stock" }
  ]
}
```

`numDimensions` must equal the model's size: 1536 for `text-embedding-3-small`, 3072 for `-large`. After changing
the model, run `npm run search:indexes` and `npm run embeddings:sync -- --all`. The filter fields let the search
filter by shop visibility, category, brand, price and stock **inside** the vector search, so filters never shrink the
result list after the fact.

### Text index: `product_text_index` (type: Atlas Search)

```json
{
  "mappings": {
    "dynamic": false,
    "fields": {
      "title": { "type": "string", "analyzer": "lucene.standard" },
      "brand": [{ "type": "string", "analyzer": "lucene.standard" }, { "type": "token", "normalizer": "lowercase" }],
      "tags": { "type": "string", "analyzer": "lucene.standard" },
      "highlights": { "type": "string", "analyzer": "lucene.standard" },
      "subcategory": { "type": "string", "analyzer": "lucene.standard" },
      "shortDescription": { "type": "string", "analyzer": "lucene.english" },
      "description": { "type": "string", "analyzer": "lucene.english" },
      "categoryId": { "type": "objectId" },
      "price": { "type": "number" },
      "stock": { "type": "number" },
      "status": { "type": "token" },
      "visibility": { "type": "token" },
      "availability": { "type": "token" },
      "isActive": { "type": "boolean" }
    }
  }
}
```

This one is optional. Without it, the keyword half uses the shop's own keyword search (the same one as `/shop?q=`),
which has no typo tolerance.

## Using it

- **Header search box:** the ✦ **AI** switch turns Smart search on or off. The choice is remembered in the browser,
  and Smart search is on by default wherever it is available. With it on:
  - while typing (after a 400 ms pause), the list shows matching **popular searches** and the **best matches by
    meaning**;
  - Enter, the Search button or "Smart search for …" opens `/shop?q=…&mode=smart`.
- **Results page:** the shop's own product cards, each with a match label (Exact name match / Top match / Strong match
  / Related; the scores are in the tooltip). Filters for category, brand, price and in stock, pages, and a link back
  to keyword search. Keyword results pages offer "Try Smart search for …".
- **Filters in words:** "under 50k", "between 20,000 and 40,000 taka", "over ৳5000", "in stock" (also ৳ / tk / taka /
  bdt / টাকা, 50k, 1.5 lakh, 15 hazar, Bangla digits). They show as a chip marked *from your search*, and removing the
  chip turns them off (`hints=false`). A filter chosen in the panel always wins. Dollar amounts ("under $1000") are
  converted only when `SEMANTIC_USD_TO_BDT` is set. Without it they're ignored, because the shop's prices are in taka
  and a guessed exchange rate would hide the right products.

## How it works

```
                 ┌─────────────── product saved (name, description, category, brand, tags, highlights changed)
                 ▼
 models/Product.js pre('save')  →  embeddingSync.stale = true, new rev        (stock / price / views: no change)
                 │
                 ▼  every 30 s, and 2 s after an edit
 embeddingJobs.ts worker: claim a batch (locked 5 min) → productText → sha256(model + text)
                 │                                   same hash as before? → mark fresh, no API call
                 ▼
 embeddings.ts → OpenAI /v1/embeddings (batches of 64, retries on 429/5xx, timeout, answer checked)
                 │
                 ▼
 products.embedding  (1536 numbers, select:false, never sent to anybody)

 GET /products/semantic-search?q=…
   queryHints.ts        "laptop under 80k" → text "laptop", maxPrice 80000
   queryEmbeddings.ts   memory LRU → MongoDB (semanticqueries) → OpenAI (≤ 120 new per minute, all visitors)
   hybridSearch.ts      $vectorSearch (filters inside, score ≥ SEMANTIC_MIN_SCORE)  ┐
                        $search (fuzzy) or the regex keyword search                 ┴→ RRF + exact-name boost
                        ranking cached 60 s → page read from products with today's prices (campaigns included)
```

### Product embeddings

`services/semanticSearch/productText.ts` builds one text per product, the most telling lines first:

```
Product: Nike Air Max 270
Brand: Nike
Category: Fashion > Shoes > Running Shoes
Summary: Comfortable running shoes with air cushioning.
Key features: Max Air unit; Breathable mesh upper
Tags: running, sneakers
Description: …(HTML removed, cut to what fits in 8000 characters)
```

Prices aren't part of it on purpose: they change often, and price ranges are filters, not meaning. The text's sha256
(with the model's name) is stored with the embedding, so the same text is never embedded twice, even when a product is
saved again or marked stale by a rename.

**Kept in step:**

| Change | What happens |
| --- | --- |
| New product (form, seed, import) | Waits for its first embedding (schema defaults); embedded within seconds |
| Name, description, short description, highlights, tags, category, sub-category, brand changed | `pre('save')` marks it stale with a new `rev`: embedded again |
| Brand renamed / merged, category renamed / moved / deleted with its products moved | `markEmbeddingsStale` for those products; only real text changes cost an API call |
| Stock, price, sold count, views, photos, flags | Nothing |
| Product deleted | The embedding is part of the document, so it is gone too. A cached ranking can't show it: pages are read with the shop's filters |
| Edited while its embedding was being made | The embedding is stored but stays stale; the next round embeds the newer text |
| OpenAI fails | Tried again 30 s, 1 min, 2 min … up to 6 h apart. After 8 tries (`SEMANTIC_EMBEDDING_MAX_ATTEMPTS`) it waits for Admin's retry, `npm run embeddings:sync -- --retry-failed`, or its next edit. A wrong key or used-up quota pauses the worker for 5 minutes |
| `OPENAI_EMBEDDING_MODEL` changed | On start, every product embedded with another model is queued again |

Several servers can run the worker together: each takes products with a lock token, so none is embedded twice at
once. `SEMANTIC_EMBEDDING_WORKER=off` turns it off on a server.

### Vector search

Atlas keeps an approximate-nearest-neighbour index of every product's embedding. A search embeds the query with the
same model and asks `$vectorSearch` for the `limit` closest products by cosine similarity, looking at
`limit × SEMANTIC_CANDIDATE_MULTIPLIER` candidates. Its `filter` (shop visibility, category with its sub-categories,
brand, price, stock) is applied inside the index. `vectorSearchScore` is the cosine similarity mapped to 0–1
(`(1 + cos) / 2`). Products below `SEMANTIC_MIN_SCORE` (0.62) are dropped, so an unusual query returns a few good
matches instead of a page of unrelated products.

### Hybrid ranking

Reciprocal Rank Fusion: each product scores `Σ weight / (k + rank)` over the two lists (meaning, keywords), with
`k = SEMANTIC_RRF_K` (60). A product whose name contains the whole query gets `SEMANTIC_EXACT_NAME_WEIGHT` extra,
as if it were also first in a third list, so "Nike Air Max 270" typed exactly is always on top. RRF needs no tuning of
score scales: a vector score of 0.8 and an Atlas Search score of 12 can't be added up, but ranks can. Setting a weight
to 0 turns that part off.

`score.relevance` in the answer is the fused score relative to the best result (the best is 1). `score.semantic` and
`score.keyword` are the raw scores of each half (null when that half didn't find the product).

## API

### `GET /api/v1/products/semantic-search`

Public. 120 requests per IP per 15 minutes (`SEMANTIC_SEARCH_RATE_LIMIT`).

| Query | |
| --- | --- |
| `q` | Required, 2–200 characters. Control characters and `<` `>` are removed |
| `mode` | `hybrid` (default), `semantic` (meaning only; falls back to keywords when that can't be used, never 503), `keyword` |
| `category` | Category slugs, `a,b` or repeated. Sub-categories are included |
| `brand` | Brand names, any capitals |
| `minPrice`, `maxPrice` | 0 to 100,000,000; min ≤ max |
| `inStock` | `true`: only products that can be ordered now |
| `hints` | `false`: don't apply filters read from the query's words |
| `page`, `limit` | `limit` 1–48, default 12. Pages go down to `SEMANTIC_MAX_RESULTS` (120) results |

```
GET /api/v1/products/semantic-search?q=comfortable%20shoes%20for%20walking%20under%205000&limit=2
```

```json
{
  "success": true,
  "query": "comfortable shoes for walking under 5000",
  "results": [
    {
      "product": { "id": "665f…", "title": "Bata Comfit Walking Shoe", "brand": "Bata", "price": 3490, "stock": 18, "image": "https://…", "…": "…" },
      "score": { "relevance": 1, "semantic": 0.8134, "keyword": 7.21, "matchedBy": ["semantic", "keyword"], "exactName": false }
    },
    {
      "product": { "id": "665e…", "title": "Apex Soft Sole Loafer", "brand": "Apex", "price": 2950, "…": "…" },
      "score": { "relevance": 0.4918, "semantic": 0.7702, "keyword": null, "matchedBy": ["semantic"], "exactName": false }
    }
  ],
  "total": 9,
  "page": 1,
  "limit": 2,
  "pages": 5,
  "filters": { "maxPrice": 5000 },
  "hints": { "maxPrice": 5000 },
  "search": {
    "requestedMode": "hybrid",
    "mode": "hybrid",
    "semantic": { "used": true },
    "keywordEngine": "atlas_search",
    "ranking": "rrf",
    "cached": false,
    "tookMs": 312
  }
}
```

Without semantic search available, or when OpenAI or the vector search fails, the same request answers with keyword
results: `"fallbackUsed": true, "searchMode": "keyword", "fallbackReason": "<a line for the shopper>"` and
`"semantic": { "used": false, "reason": "timeout" }`. Every answer also has `searchId` (for feedback) and `message`.
The reasons, the timeouts, the circuit breaker and the feedback are in [SEARCH_ANALYTICS.md](SEARCH_ANALYTICS.md).

Errors use the standard shape:

```json
{ "success": false, "code": "INVALID_QUERY", "message": "Type at least 2 characters to search", "errors": { "q": "Type at least 2 characters to search" } }
{ "success": false, "code": "RATE_LIMITED", "message": "Too many searches in a short time. …", "retryAfter": 540 }
```

### `GET /api/v1/products/semantic-search/suggestions?q=`

Public, 300 per IP per 15 minutes. Under 2 characters gives empty lists. Products are found by meaning from 4
characters on (`SEMANTIC_SUGGEST_MIN_CHARS`), otherwise by keywords. Suggested searches come only from the
[popular searches](SEARCH.md#popular-searches), which are counted once per person per day with consent. Other
visitors' raw queries are never shown.

```json
{
  "success": true,
  "queries": [{ "text": "running shoes", "source": "popular" }],
  "products": [{ "id": "665f…", "title": "Nike Air Max 270", "brand": "Nike", "categoryName": "Shoes", "price": 12000, "discount": 0, "image": "https://…", "stock": 5, "availability": "available" }],
  "semantic": true
}
```

### `GET /api/v1/products/semantic-search/status`

`{ "success": true, "available": false, "reason": "index_missing", "keywordEngine": "regex" }`. The header uses it
to decide whether to show the ✦ switch.

### Admin

| Method | Endpoint | |
| --- | --- | --- |
| GET | `/api/v1/admin/semantic-search` | 🔒 Admin. Model, products embedded / waiting / failed, the state of both indexes, the worker's last run and error |
| POST | `/api/v1/admin/semantic-search/retry` | 🔒 Admin. Products that gave up are queued again: `{ "success": true, "queued": 3 }`. Audit-logged |

## Cost, speed and abuse protection

- **Product embeddings:** only for new texts (hash check), in batches. `text-embedding-3-small` costs a fraction of a
  cent for a whole shop of a few thousand products.
- **Query embeddings:** one per distinct query and model, kept in memory (1000 most recent) and in MongoDB
  (`semanticqueries`, 30 days after last use). The same query from many visitors, or a later page, costs nothing.
  At most `SEMANTIC_QUERY_EMBEDS_PER_MINUTE` (120) new ones per minute for all visitors together. Over that,
  searches use keywords (`reason: "busy"`), so nobody can run up the OpenAI bill.
- **Rankings** are cached for 60 s (`SEMANTIC_RESULT_CACHE_SECONDS`); pages are sliced from them.
- Timeouts: 10 s per OpenAI call, 8 s per database query. A search whose visitor left is cancelled.
- **Redis:** this project has no Redis, so MongoDB is the shared cache. A Redis layer would sit between the memory
  cache and MongoDB, with the same key (model + normalized query).
- Responses never contain embeddings: the fields are `select: false` and removed in `toJSON`.

## Environment

All optional except the key. Defaults are in `backend/.env.example`.

| Variable | Default | |
| --- | --- | --- |
| `OPENAI_API_KEY` | — | Turns Smart search on |
| `OPENAI_EMBEDDING_MODEL` | `text-embedding-3-small` | |
| `OPENAI_EMBEDDING_DIMENSIONS` | from the model (1536) | Must match the vector index |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | An OpenAI-compatible gateway |
| `OPENAI_EMBEDDING_TIMEOUT_MS` / `_MAX_RETRIES` / `_BATCH_SIZE` | 10000 / 3 / 64 | |
| `SEMANTIC_SEARCH_ENABLED` | true | false: keywords only, nothing sent to OpenAI |
| `SEMANTIC_VECTOR_INDEX` / `SEMANTIC_TEXT_INDEX` | `product_embedding_index` / `product_text_index` | |
| `SEMANTIC_RRF_K`, `SEMANTIC_WEIGHT`, `SEMANTIC_KEYWORD_WEIGHT`, `SEMANTIC_EXACT_NAME_WEIGHT` | 60, 1, 1, 1 | Ranking |
| `SEMANTIC_MIN_SCORE` | 0.62 | Higher = stricter |
| `SEMANTIC_MAX_RESULTS` / `SEMANTIC_CANDIDATE_MULTIPLIER` | 120 / 15 | |
| `SEMANTIC_RESULT_CACHE_SECONDS`, `SEMANTIC_QUERY_CACHE_SIZE`, `SEMANTIC_QUERY_RETENTION_DAYS` | 60, 1000, 30 | |
| `SEMANTIC_QUERY_EMBEDS_PER_MINUTE` | 120 | New OpenAI calls for queries, all visitors |
| `SEMANTIC_SUGGEST_MIN_CHARS` | 4 | |
| `SEMANTIC_SEARCH_RATE_LIMIT` / `SEMANTIC_SUGGEST_RATE_LIMIT` | 120 / 300 | Per IP per 15 minutes |
| `SEMANTIC_USD_TO_BDT` | — | "under $1000" → taka |
| `SEMANTIC_EMBEDDING_WORKER`, `_POLL_MS`, `_WORKER_BATCH`, `_MAX_ATTEMPTS` | on, 30000, 32, 8 | Background embedding |

On Render, `OPENAI_API_KEY` is listed in `render.yaml` (entered in the dashboard).

## Testing

`backend/test/semanticSearch.test.ts` (in-memory MongoDB, with OpenAI replaced by a fake `fetch`) covers: batching,
deduplication, response validation, 429 retries and errors; the product text; embeddings made on create, kept on
stock/price changes, remade on a new name, unchanged texts not re-sent, failures retried and given up, the admin
retry, and deleted products; the API's validation, keyword fallback with its reason (also for `mode=semantic`),
filters, filters read from words, pages, empty results, suggestions, status and the rate limit; and the RRF ranking
and the `$vectorSearch` pipeline.

The in-memory database has no Atlas Search, so real vector results can only be checked against Atlas:

```
npm run embeddings:status
curl "http://localhost:3000/api/v1/products/semantic-search?q=shoes%20for%20running%20long%20distances"
curl "http://localhost:3000/api/v1/products/semantic-search?q=affordable%20laptop%20for%20programming"
curl "http://localhost:3000/api/v1/products/semantic-search?q=comfortable%20office%20chair%20for%20back%20support"
curl "http://localhost:3000/api/v1/products/semantic-search?q=gift%20for%20someone%20who%20loves%20photography"
curl "http://localhost:3000/api/v1/products/semantic-search?q=wireless%20headphones%20with%20good%20battery%20life"
```

`search.semantic.used` should be `true`, and results should include products that share no words with the query.

## Where things are

| | |
| --- | --- |
| `backend/src/config/semanticSearch.ts` | Settings |
| `backend/src/services/semanticSearch/embeddings.ts` | The embedding service (OpenAI) |
| `backend/src/services/semanticSearch/productText.ts` | A product's text and hash |
| `backend/src/services/semanticSearch/embeddingJobs.ts` | Background embedding, retries, stale marking |
| `backend/src/services/semanticSearch/queryEmbeddings.ts` | Query embedding cache and budget |
| `backend/src/services/semanticSearch/queryHints.ts` | Filters said in words |
| `backend/src/services/semanticSearch/hybridSearch.ts` | The search, ranking, suggestions |
| `backend/src/services/semanticSearch/searchIndexes.ts` | Index definitions and states |
| `backend/src/services/semanticSearch/types.ts` | Server types (ProductEmbedding, EmbeddingResponse, EmbeddingError) |
| `backend/src/controllers/semanticSearchController.ts`, `routes/semanticSearchRoutes.ts`, `routes/adminSemanticSearchRoutes.ts` | API |
| `backend/src/validators/semanticSearchValidator.ts` | Zod schemas |
| `backend/src/models/Product.js` (`embedding`, `embeddingSync`), `models/SemanticQuery.ts` | Storage |
| `backend/src/scripts/semanticSearchSetup.ts` | `search:indexes`, `embeddings:sync`, `embeddings:status` |
| `shared/src/semanticSearch.ts` | API contract (SemanticSearchQuery, SemanticSearchResult, SemanticSearchFilters, SemanticSuggestion…) |
| `frontend/src/components/search/SearchBar.tsx`, `SmartSuggestions.tsx`, `SemanticResults.tsx` | The search box and results |
| `frontend/src/hooks/useSmartSearch.ts`, `useSemanticSuggestions.ts`, `useSemanticSearch.ts`, `api/semanticSearchApi.ts` | Data |
