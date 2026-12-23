// Odd-price detection (docs/PRICE_ANOMALY.md), from the environment with safe defaults.
// Read on every use, so tests and a restart-free change of the environment both work.

const numberFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const raw = process.env[name]?.trim();
  const n = Number(raw);
  return raw && Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};
const intFromEnv = (name: string, fallback: number, min: number, max: number) => Math.round(numberFromEnv(name, fallback, min, max));

export const priceAnomalyConfig = () => {
  const low = intFromEnv('PRICE_ANOMALY_LOW_THRESHOLD', 30, 1, 99);
  const medium = Math.max(low + 1, intFromEnv('PRICE_ANOMALY_MEDIUM_THRESHOLD', 50, 2, 99));
  const high = Math.max(medium + 1, intFromEnv('PRICE_ANOMALY_HIGH_THRESHOLD', 70, 3, 99));
  const critical = Math.max(high + 1, intFromEnv('PRICE_ANOMALY_CRITICAL_THRESHOLD', 90, 4, 100));
  return {
    /** false: prices aren't analysed; the moderation rules then fall back to FRAUD-PRICE. */
    enabled: process.env.PRICE_ANOMALY_ENABLED !== 'false',
    /** Risk score (0-100) from which each level starts. */
    thresholds: { low, medium, high, critical },
    /** Comparable products needed at the brand / subcategory levels; the whole category needs 3 more. */
    minComparables: intFromEnv('PRICE_ANOMALY_MIN_COMPARABLES', 5, 3, 100),
    /** Listed products read per category for the statistics (most recently updated first). */
    maxComparables: intFromEnv('PRICE_ANOMALY_MAX_COMPARABLES', 400, 50, 5000),
    /** At most this many listings per seller count: one seller can't move the reference prices. */
    maxPerSeller: intFromEnv('PRICE_ANOMALY_MAX_PER_SELLER', 3, 1, 50),
    /** How long category statistics are kept (a price change in the category clears them sooner). */
    cacheMs: intFromEnv('PRICE_ANOMALY_CACHE_MS', 10 * 60_000, 0, 24 * 3_600_000),
    /** Points per unit of |ln(price / median)|, and their maximum: the price's distance from comparable products. */
    deviationScale: numberFromEnv('PRICE_ANOMALY_DEVIATION_SCALE', 40, 1, 200),
    deviationMax: numberFromEnv('PRICE_ANOMALY_DEVIATION_MAX', 80, 0, 100),
    /** Tukey fences on log prices: outside k × IQR is an outlier, outside 2k an extreme one. */
    iqrK: numberFromEnv('PRICE_ANOMALY_IQR_K', 1.5, 0.5, 5),
    /** |robust z| (MAD on log prices) above which a price is an extreme outlier. */
    madZ: numberFromEnv('PRICE_ANOMALY_MAD_Z', 3.5, 1, 20),
    outlierPoints: numberFromEnv('PRICE_ANOMALY_OUTLIER_POINTS', 10, 0, 50),
    extremeOutlierPoints: numberFromEnv('PRICE_ANOMALY_EXTREME_OUTLIER_POINTS', 20, 0, 50),
    /** A change of the price by this factor or more (up, or down to 1/factor) counts as extreme. 3 = +200 % / −67 %. */
    changeFactor: numberFromEnv('PRICE_ANOMALY_CHANGE_FACTOR', 3, 1.5, 100),
    changeScale: numberFromEnv('PRICE_ANOMALY_CHANGE_SCALE', 14, 0, 100),
    changeMax: numberFromEnv('PRICE_ANOMALY_CHANGE_MAX', 40, 0, 100),
    /** Extreme changes are measured against the oldest price of this window too (small steps add up). */
    changeWindowDays: intFromEnv('PRICE_ANOMALY_CHANGE_WINDOW_DAYS', 7, 1, 90),
    /** More price changes than this in 24 hours add points (repeated changes to find what passes). */
    maxChangesPerDay: intFromEnv('PRICE_ANOMALY_MAX_CHANGES_PER_DAY', 3, 1, 100),
    repeatPoints: numberFromEnv('PRICE_ANOMALY_REPEAT_POINTS', 10, 0, 50),
    /** A discount from a regular price in the usual range, up to this share off, counts as a promotion. */
    maxPromoDiscount: numberFromEnv('PRICE_ANOMALY_MAX_PROMO_DISCOUNT', 0.6, 0, 0.95),
    /** A promotion's low price weighs this much (0.5 = half the points). */
    promoFactor: numberFromEnv('PRICE_ANOMALY_PROMO_FACTOR', 0.5, 0, 1),
    /** Without comparable products the score stays below this (nothing is flagged on too little data). */
    noDataMaxScore: intFromEnv('PRICE_ANOMALY_NO_DATA_MAX_SCORE', 49, 0, 100),
    /** Prices above this are refused as invalid (৳). */
    maxPrice: numberFromEnv('PRICE_ANOMALY_MAX_PRICE', 10_000_000, 1000, 1e10),
    /** A medium-risk listing with the seller's explanation is published (with a warning) instead of flagged. */
    allowMediumWithExplanation: process.env.PRICE_ANOMALY_MEDIUM_ALLOW_WITH_EXPLANATION !== 'false',
  };
};

export type PriceAnomalyConfig = ReturnType<typeof priceAnomalyConfig>;
