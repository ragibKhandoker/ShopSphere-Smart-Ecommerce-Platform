import type { SearchIndexState } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { semanticSearchConfig } from '../../config/semanticSearch.ts';
import Product from '../../models/Product.js';

// The two MongoDB Atlas Search indexes on products (docs/SEMANTIC_SEARCH.md):
//
//   product_embedding_index  (type vectorSearch)  `embedding` with cosine similarity, and the fields a semantic search
//                                                  filters on, so filtering happens inside the vector search.
//   product_text_index       (type search)        Atlas Search full text for the keyword half of hybrid search: typo
//                                                  tolerant (fuzzy) matching on name, brand, tags and descriptions.
//
// Created or updated by `npm run search:indexes` (scripts/semanticSearchSetup.ts), never on startup: building one is
// work for the cluster, and the free tier (M0) allows only three. Atlas builds them in the background, usually within
// a minute for a shop this size; until an index is ready, searches go on without it (keywords by regex, no meaning).

/** The vector index: its size must equal the embedding model's (OPENAI_EMBEDDING_DIMENSIONS). */
export const vectorIndexDefinition = (dimensions = semanticSearchConfig().dimensions) => ({
  fields: [
    { type: 'vector', path: 'embedding', numDimensions: dimensions, similarity: 'cosine' },
    // Pre-filters (hybridSearch.ts vectorFilter): which products are in the shop, and the search's own filters.
    { type: 'filter', path: 'isActive' },
    { type: 'filter', path: 'status' },
    { type: 'filter', path: 'visibility' },
    { type: 'filter', path: 'availability' },
    { type: 'filter', path: 'categoryId' },
    { type: 'filter', path: 'brand' },
    { type: 'filter', path: 'price' },
    { type: 'filter', path: 'stock' },
  ],
});

/** The full-text index. Words in `string` fields, exact values in `token` ones (for filters). */
export const textIndexDefinition = () => ({
  mappings: {
    dynamic: false,
    fields: {
      title: { type: 'string', analyzer: 'lucene.standard' },
      brand: [
        { type: 'string', analyzer: 'lucene.standard' },
        // Filtering by brand name, any capitals.
        { type: 'token', normalizer: 'lowercase' },
      ],
      tags: { type: 'string', analyzer: 'lucene.standard' },
      highlights: { type: 'string', analyzer: 'lucene.standard' },
      subcategory: { type: 'string', analyzer: 'lucene.standard' },
      shortDescription: { type: 'string', analyzer: 'lucene.english' },
      description: { type: 'string', analyzer: 'lucene.english' },
      categoryId: { type: 'objectId' },
      price: { type: 'number' },
      stock: { type: 'number' },
      status: { type: 'token' },
      visibility: { type: 'token' },
      availability: { type: 'token' },
      isActive: { type: 'boolean' },
    },
  },
});

export interface SearchIndexStates {
  vector: SearchIndexState;
  text: SearchIndexState;
  /** Why the indexes can't be used at all (not on Atlas), or what is wrong with one. */
  problem: string | null;
}

interface ListedIndex {
  name: string;
  type?: string;
  status?: string;
  queryable?: boolean;
  latestDefinition?: { fields?: { type?: string; numDimensions?: number }[] };
}

const products = () => {
  const db = mongoose.connection.db;
  if (!db) throw new Error('The database is not connected');
  return db.collection(Product.collection.collectionName);
};

const stateOf = (index: ListedIndex | undefined): SearchIndexState => {
  if (!index) return 'missing';
  if (index.queryable) return 'ready';
  return index.status === 'FAILED' ? 'failed' : 'building';
};

let cached: { at: number; states: SearchIndexStates } | null = null;
let checking: Promise<SearchIndexStates> | null = null;

const check = async (): Promise<SearchIndexStates> => {
  const config = semanticSearchConfig();
  let listed: ListedIndex[];
  try {
    listed = (await products().listSearchIndexes().toArray()) as ListedIndex[];
  } catch (err) {
    // A database that isn't Atlas (a local mongod, the tests' in-memory one) has no search indexes at all.
    return { vector: 'unsupported', text: 'unsupported', problem: `Atlas Search isn't available on this database: ${(err as Error).message}` };
  }
  const vectorIndex = listed.find((i) => i.name === config.vectorIndex);
  let vector = stateOf(vectorIndex);
  let problem: string | null = null;
  const size = vectorIndex?.latestDefinition?.fields?.find((f) => f.type === 'vector')?.numDimensions;
  if (vector === 'ready' && size !== undefined && size !== config.dimensions) {
    // Searching it with vectors of another size fails: run npm run search:indexes after changing the model.
    vector = 'failed';
    problem = `The vector index has ${size} dimensions, the embedding model ${config.dimensions}: run npm run search:indexes`;
  }
  return { vector, text: stateOf(listed.find((i) => i.name === config.textIndex)), problem };
};

/** The state of both indexes, asked again at most every SEMANTIC_INDEX_CHECK_SECONDS. Never throws. */
export const searchIndexStates = async ({ fresh = false } = {}): Promise<SearchIndexStates> => {
  const maxAge = semanticSearchConfig().indexCheckSeconds * 1000;
  if (!fresh && cached && Date.now() - cached.at < maxAge) return cached.states;
  checking ??= check()
    .catch((err: Error): SearchIndexStates => ({ vector: 'missing', text: 'missing', problem: err.message }))
    .then((states) => {
      cached = { at: Date.now(), states };
      return states;
    })
    .finally(() => {
      checking = null;
    });
  return checking;
};

/** A search found an index broken or gone (it was deleted in Atlas): look again on the next search. */
export const forgetIndexStates = () => {
  cached = null;
};

export type IndexChange = 'created' | 'updated' | 'unchanged';

/** Creates both indexes, or updates their definitions. For the setup script; needs Atlas. */
export const ensureSearchIndexes = async (): Promise<Record<'vector' | 'text', IndexChange>> => {
  const config = semanticSearchConfig();
  const collection = products();
  const listed = (await collection.listSearchIndexes().toArray()) as (ListedIndex & { latestDefinition?: unknown })[];
  const wanted = [
    { key: 'vector' as const, name: config.vectorIndex, type: 'vectorSearch', definition: vectorIndexDefinition(config.dimensions) },
    { key: 'text' as const, name: config.textIndex, type: 'search', definition: textIndexDefinition() },
  ];
  const result = { vector: 'unchanged', text: 'unchanged' } as Record<'vector' | 'text', IndexChange>;
  for (const index of wanted) {
    const existing = listed.find((i) => i.name === index.name);
    if (!existing) {
      await collection.createSearchIndex({ name: index.name, type: index.type, definition: index.definition });
      result[index.key] = 'created';
    } else if (JSON.stringify(existing.latestDefinition) !== JSON.stringify(index.definition)) {
      // Atlas may write the definition back in another key order: an update with the same content is harmless.
      await collection.updateSearchIndex(index.name, index.definition);
      result[index.key] = 'updated';
    }
  }
  forgetIndexStates();
  return result;
};
