import mongoose from 'mongoose';

// Searches whose meaning was worked out (docs/SEMANTIC_SEARCH.md): the query embedding, so the same search never
// costs a second call to OpenAI, on any server, after a restart too. Holds no account, IP or other personal data, and
// is never shown to anybody (suggested searches come from the popular ones, services/popularSearches.ts).

const semanticQuerySchema = new mongoose.Schema(
  {
    /** As typed, with single spaces (the first time it was searched). */
    text: { type: String, required: true, trim: true, maxlength: 200 },
    /** utils/searchKeyword.ts normalizeKeyword: what makes two searches the same. */
    normalized: { type: String, required: true, maxlength: 200 },
    /** The embedding model and its vector. A change of model makes the old ones useless: they are not read. */
    model: { type: String, required: true },
    embedding: { type: [Number], required: true, select: false },
    /** How often it was searched: which searches are worth keeping cached. */
    hits: { type: Number, default: 1, min: 0 },
    lastUsedAt: { type: Date, default: Date.now },
    /** MongoDB deletes it at this moment (TTL), SEMANTIC_QUERY_RETENTION_DAYS after its last use. */
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

semanticQuerySchema.index({ normalized: 1, model: 1 }, { unique: true });
semanticQuerySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('SemanticQuery', semanticQuerySchema);
