import type { CircuitState } from '@shopsphere/shared';
import { semanticSearchConfig } from '../../config/semanticSearch.ts';

// A circuit breaker (docs/SEARCH_ANALYTICS.md) in front of the embedding service, so an OpenAI outage costs shoppers
// nothing but meaning: their searches use keywords at once instead of waiting for a timeout each.
//
//   CLOSED     Calls go through. SEARCH_CIRCUIT_BREAKER_THRESHOLD failures in a row open it.
//   OPEN       No calls for SEARCH_CIRCUIT_BREAKER_RESET_MS: they fail at once (CIRCUIT_OPEN), searches fall back.
//   HALF_OPEN  Then up to SEARCH_CIRCUIT_BREAKER_HALF_OPEN_REQUESTS test calls at once; the rest still fail at once.
//              A test call that works closes the circuit; one that fails opens it again for another reset period.
//
// A failure is what says the service is unhealthy: a timeout, 429, 5xx, a network error, an unusable answer or a
// refused key. A refused input or a search the shopper left isn't. Searches and the background embedding of products
// share the breaker, since they use the same provider.
//
// In memory: each server instance has its own breaker. With several instances each one finds out by itself (after
// THRESHOLD failures of its own), which only means a few more calls to an unhealthy provider. A shared breaker needs
// shared state (Redis), which this project doesn't have.

export type Outcome = 'success' | 'failure' | 'neutral';

export interface CircuitSnapshot {
  state: CircuitState;
  consecutiveFailures: number;
  openedAt: Date | null;
  retryAt: Date | null;
  threshold: number;
  resetMs: number;
}

export interface BreakerSettings {
  threshold: number;
  resetMs: number;
  halfOpenRequests: number;
}

export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private failures = 0;
  private openedAt = 0;
  private trials = 0;

  private readonly settings: () => BreakerSettings;
  private readonly now: () => number;
  private readonly onChange: (from: CircuitState, to: CircuitState) => void;

  /** `settings` is read on every use; `now` can be replaced in tests. */
  constructor(settings: () => BreakerSettings, now: () => number = Date.now, onChange: (from: CircuitState, to: CircuitState) => void = () => {}) {
    this.settings = settings;
    this.now = now;
    this.onChange = onChange;
  }

  private move(to: CircuitState) {
    if (to === this.state) return;
    const from = this.state;
    this.state = to;
    this.onChange(from, to);
  }

  /** The state now: an open circuit whose reset period is over reads as half open. */
  current(): CircuitState {
    if (this.state === 'OPEN' && this.now() - this.openedAt >= this.settings().resetMs) {
      this.move('HALF_OPEN');
      this.trials = 0;
    }
    return this.state;
  }

  /**
   * May a call be made now? Takes a test slot while half open: every true must be followed by exactly one
   * record(), whatever happens.
   */
  allow(): boolean {
    const state = this.current();
    if (state === 'CLOSED') return true;
    if (state === 'OPEN') return false;
    if (this.trials >= this.settings().halfOpenRequests) return false;
    this.trials++;
    return true;
  }

  /** How an allowed call went. */
  record(outcome: Outcome) {
    const wasTrial = this.state === 'HALF_OPEN';
    if (wasTrial) this.trials = Math.max(0, this.trials - 1);
    if (outcome === 'success') {
      this.failures = 0;
      this.move('CLOSED');
    } else if (outcome === 'failure') {
      this.failures++;
      if (wasTrial || this.failures >= this.settings().threshold) {
        this.openedAt = this.now();
        this.trials = 0;
        this.move('OPEN');
      }
    }
  }

  snapshot(): CircuitSnapshot {
    const state = this.current();
    const { threshold, resetMs } = this.settings();
    const open = state !== 'CLOSED' && this.openedAt > 0;
    return {
      state,
      consecutiveFailures: this.failures,
      openedAt: open ? new Date(this.openedAt) : null,
      retryAt: state === 'OPEN' ? new Date(this.openedAt + resetMs) : null,
      threshold,
      resetMs,
    };
  }

  /** Back to closed (tests). */
  reset() {
    this.state = 'CLOSED';
    this.failures = 0;
    this.openedAt = 0;
    this.trials = 0;
  }
}

/** The breaker of the embedding service (embeddings.ts embedTexts). */
export const embeddingBreaker = new CircuitBreaker(
  () => {
    const c = semanticSearchConfig();
    return { threshold: c.breakerThreshold, resetMs: c.breakerResetMs, halfOpenRequests: c.breakerHalfOpenRequests };
  },
  Date.now,
  (from, to) => {
    if (to === 'OPEN') console.warn(`[semantic] embedding service circuit OPEN (was ${from}): searches use keywords for now`);
    else if (to === 'CLOSED') console.log('[semantic] embedding service circuit CLOSED: semantic search is back');
  },
);
