import type { SemanticUnavailableReason } from '@shopsphere/shared';
import type mongoose from 'mongoose';

// The server's own types for semantic search (docs/SEMANTIC_SEARCH.md). What the API sends is in the shared
// contract (shared/src/semanticSearch.ts).

/** One vector: OPENAI_EMBEDDING_DIMENSIONS finite numbers. */
export type Embedding = number[];

/** What the embedding service gives back for a list of texts, in their order. */
export interface EmbeddingResponse {
  model: string;
  embeddings: Embedding[];
  /** Tokens OpenAI counted for the call(s): for the logs, and to watch the cost. */
  promptTokens: number;
}

/** A product's embedding and how up to date it is, as stored on the product (models/Product.js). */
export interface ProductEmbedding {
  productId: mongoose.Types.ObjectId;
  embedding?: Embedding;
  stale: boolean;
  rev?: string;
  hash?: string;
  model?: string;
  embeddedAt?: Date;
  attempts: number;
  retryAt?: Date;
  lastError?: string;
  gaveUp: boolean;
}

/** Why a call to the embedding service failed. `retryable`: the same call may work later. */
export type EmbeddingErrorCode =
  | 'NOT_CONFIGURED' // no OPENAI_API_KEY, or semantic search turned off
  | 'INVALID_INPUT' // nothing to embed, or a text too long
  | 'AUTH_FAILED' // 401 / 403: a wrong or revoked key
  | 'RATE_LIMITED' // 429 after every retry: too many calls, or the account's quota is used up
  | 'TIMEOUT'
  | 'NETWORK' // OpenAI couldn't be reached
  | 'API_ERROR' // any other answer that isn't a success
  | 'BAD_RESPONSE' // a success whose content isn't what an embedding answer must be
  | 'CIRCUIT_OPEN' // the circuit breaker (circuitBreaker.ts) holds calls back after repeated failures
  | 'CANCELLED'; // the caller gave up (its AbortSignal fired): says nothing about the service

export class EmbeddingError extends Error {
  readonly code: EmbeddingErrorCode;
  readonly status: number | null;
  readonly retryable: boolean;
  /** From Retry-After, when OpenAI said how long to wait (ms). */
  readonly retryAfterMs: number | null;

  constructor(code: EmbeddingErrorCode, message: string, { status = null, retryable = false, retryAfterMs = null }: { status?: number | null; retryable?: boolean; retryAfterMs?: number | null } = {}) {
    super(message);
    this.name = 'EmbeddingError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Whether meaning can be used for searches right now, and if not, why. */
export type SemanticReadiness = { ready: true } | { ready: false; reason: SemanticUnavailableReason };
