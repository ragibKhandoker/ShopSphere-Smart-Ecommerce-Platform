// Semantic search setup (docs/SEMANTIC_SEARCH.md). Needs MONGODB_URI (MongoDB Atlas) and, to embed, OPENAI_API_KEY.
//
//   npm run search:indexes                         create or update the two Atlas Search indexes on products
//   npm run embeddings:sync                        embed every product whose embedding is missing or out of date, now
//   npm run embeddings:sync -- --retry-failed      the same, after queueing again the products that gave up
//   npm run embeddings:sync -- --all               embed every product again (after changing how the text is built)
//   npm run embeddings:status                      counts and index states, nothing changes
//
// The API server does the embedding by itself in the background too: embeddings:sync is for the first fill of a big
// shop, or to see right away that it works. Safe to run while the server runs: they never take the same product.

import 'dotenv/config';
import mongoose from 'mongoose';
import connectDB from '../config/db.js';
import { semanticSearchConfig } from '../config/semanticSearch.ts';
import { embeddingCounts, markEmbeddingsStale, queueMissingEmbeddings, retryFailedEmbeddings, syncAllEmbeddings } from '../services/semanticSearch/embeddingJobs.ts';
import { ensureSearchIndexes, searchIndexStates } from '../services/semanticSearch/searchIndexes.ts';

const [command = 'status', ...flags] = process.argv.slice(2);
const has = (flag: string) => flags.includes(flag);

const showStatus = async () => {
  const config = semanticSearchConfig();
  const [counts, indexes] = await Promise.all([embeddingCounts(), searchIndexStates({ fresh: true })]);
  console.log(`Model:          ${config.model} (${config.dimensions} dimensions)${config.configured ? '' : '  ⚠️  OPENAI_API_KEY is not set'}`);
  console.log(`Products:       ${counts.total} total, ${counts.embedded} embedded, ${counts.pending} waiting, ${counts.failed} failed`);
  console.log(`Vector index:   ${config.vectorIndex}: ${indexes.vector}`);
  console.log(`Text index:     ${config.textIndex}: ${indexes.text}`);
  if (indexes.problem) console.log(`Note:           ${indexes.problem}`);
};

const run = async () => {
  await connectDB();
  try {
    if (command === 'indexes') {
      const result = await ensureSearchIndexes();
      console.log(`Vector index: ${result.vector}. Text index: ${result.text}.`);
      console.log('Atlas builds them in the background (usually within a minute or two). Check with: npm run embeddings:status');
    } else if (command === 'sync') {
      if (!semanticSearchConfig().configured) throw new Error('OPENAI_API_KEY is not set (or SEMANTIC_SEARCH_ENABLED=false): nothing can be embedded.');
      const queued = await queueMissingEmbeddings();
      if (queued) console.log(`Queued ${queued} product(s) that had no embedding yet.`);
      if (has('--all')) console.log(`Queued all ${await markEmbeddingsStale({})} product(s) again.`);
      if (has('--retry-failed')) console.log(`Queued ${await retryFailedEmbeddings()} failed product(s) again.`);
      const total = await syncAllEmbeddings((round) => {
        if (round.claimed) console.log(`  ${round.embedded} embedded, ${round.unchanged} unchanged, ${round.failed} failed`);
      });
      console.log(`Done: ${total.embedded} embedded, ${total.unchanged} unchanged, ${total.failed} failed.`);
      if (total.failed) console.log('Failed products are tried again later by the server (the reason is in the log above).');
    } else if (command !== 'status') {
      throw new Error(`Unknown command "${command}": use indexes, sync or status`);
    }
    await showStatus();
  } finally {
    await mongoose.disconnect();
  }
};

run().catch((err: Error) => {
  console.error(`❌ ${err.message}`);
  process.exit(1);
});
