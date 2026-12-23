// Retrieval metrics of the search evaluation suite (docs/ASSISTANT_EVALUATION.md). Pure functions over the graded
// relevance of a ranked list, so they can be checked by hand and unit-tested. A grade is 0 (irrelevant), 1 (slightly
// relevant), 2 (relevant) or 3 (highly relevant); position 0 is the top result.
//
//   Precision@K  = relevant results in the top K / K                         (K, not the number returned: a search
//                                                                             that returns 2 of 5 can't score 100 %)
//   Recall@K     = expected products in the top K / expected products        (null without expected products)
//   F1           = 2PR / (P + R)                                             (0 when P + R = 0; null without recall)
//   RR           = 1 / rank of the first relevant result                     (0 when none); MRR = mean of RR
//   DCG@K        = Σ_{i=1..K} (2^grade_i − 1) / log2(i + 1)
//   NDCG@K       = DCG@K / IDCG@K, IDCG from the grades sorted best first     (null when IDCG = 0)
//   Hit@K        = at least one relevant result in the top K; hit rate = share of queries with a hit

export type Grade = number;

const top = <T>(list: readonly T[], k: number) => list.slice(0, Math.max(0, Math.floor(k)));

export const precisionAtK = (grades: readonly Grade[], k: number): number => {
  if (k <= 0) return 0;
  return top(grades, k).filter((g) => g > 0).length / k;
};

/** `expected[i]`: the result at position i is one of the case's expected products. */
export const recallAtK = (expected: readonly boolean[], k: number, totalExpected: number): number | null => {
  if (totalExpected <= 0) return null;
  return Math.min(1, top(expected, k).filter(Boolean).length / totalExpected);
};

export const f1Score = (precision: number | null, recall: number | null): number | null => {
  if (precision === null || recall === null) return null;
  return precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
};

export const reciprocalRank = (grades: readonly Grade[]): number => {
  const first = grades.findIndex((g) => g > 0);
  return first === -1 ? 0 : 1 / (first + 1);
};

export const dcgAtK = (grades: readonly Grade[], k: number): number =>
  top(grades, k).reduce((sum, g, i) => sum + (2 ** Math.max(0, g) - 1) / Math.log2(i + 2), 0);

/** `ideal`: every relevant grade known for the query (any order). */
export const ndcgAtK = (grades: readonly Grade[], ideal: readonly Grade[], k: number): number | null => {
  const idcg = dcgAtK([...ideal].filter((g) => g > 0).sort((a, b) => b - a), k);
  return idcg === 0 ? null : Math.min(1, dcgAtK(grades, k) / idcg);
};

export const hitAtK = (grades: readonly Grade[], k: number): boolean => top(grades, k).some((g) => g > 0);

// ---------- Aggregates ----------

/** Mean of the numbers given (nulls left out); null when there are none. */
export const mean = (values: readonly (number | null | undefined)[]): number | null => {
  const known = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
};

/** The p-th percentile (0-100), nearest-rank method; null for an empty list. */
export const percentile = (values: readonly number[], p: number): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
};

export const median = (values: readonly number[]): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** part / whole; null when whole is 0. */
export const share = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

/** (current − baseline) / |baseline|; null when either is missing or the baseline is 0. */
export const relativeChange = (baseline: number | null, current: number | null): number | null =>
  baseline === null || current === null || baseline === 0 ? null : (current - baseline) / Math.abs(baseline);

/** Rounded for storage and display: 4 decimals. */
export const round4 = (n: number | null): number | null => (n === null ? null : Math.round(n * 10_000) / 10_000);
