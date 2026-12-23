// Copied-photo detection (docs/COPIED_PHOTOS.md), from the environment with safe defaults.
// Read on every use, so tests and a restart-free change of the environment both work.

const intFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const n = Number(process.env[name]);
  return process.env[name]?.trim() && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

/** Supported hash sizes: 8 (8×8 = 64-bit hashes, the default) or 16 (256-bit). */
const HASH_SIZES = [8, 16];

export const imageHashingConfig = () => {
  const size = intFromEnv('IMAGE_HASH_SIZE', 8, 8, 16);
  const hashSize = HASH_SIZES.includes(size) ? size : 8;
  return {
    /** false: photos aren't hashed or compared; stored hashes and matches stay. */
    enabled: process.env.IMAGE_HASHING_ENABLED !== 'false',
    /**
     * The algorithm version stored with each hash. Raise it after changing the algorithm (or IMAGE_HASH_SIZE), then
     * reprocess "outdated" photos: hashes of different versions are never compared.
     */
    version: intFromEnv('IMAGE_HASH_ALGORITHM_VERSION', 1, 1, 1000),
    /** Side of the hash grid: bits = hashSize². */
    hashSize,
    bits: hashSize * hashSize,
    /**
     * Largest Hamming distances (differing bits) still treated as similar. Tuned for 64-bit hashes:
     * 0 same picture, 1-5 very similar, 6-10 possibly similar, above 10 not compared further.
     */
    phashMaxDistance: intFromEnv('IMAGE_PHASH_MAX_DISTANCE', 10, 0, 128),
    dhashMaxDistance: intFromEnv('IMAGE_DHASH_MAX_DISTANCE', 10, 0, 128),
    /** pHash distance up to which a match is "very high" similarity. */
    highDistance: intFromEnv('IMAGE_HASH_HIGH_DISTANCE', 5, 0, 64),
    /**
     * Only one of the two hashes close (the other disagrees): reported, as "potential" at most, only within this many
     * bits. Calibrated on product-style photos: 5 reported 3 % of similar-looking unrelated pairs, 3 reported 1.3 %.
     */
    singleSignalDistance: intFromEnv('IMAGE_HASH_SINGLE_SIGNAL_DISTANCE', 3, 0, 64),
    /** Crops: the largest pHash distance between a photo and a cropped region of another. */
    cropMaxDistance: intFromEnv('IMAGE_HASH_CROP_MAX_DISTANCE', 6, 0, 64),
    /** Largest photo file read (bytes), and largest side (px) decoded: protects memory and CPU. */
    maxFileSize: intFromEnv('IMAGE_HASH_MAX_FILE_SIZE', 10 * 1024 * 1024, 100_000, 50 * 1024 * 1024),
    maxDimension: intFromEnv('IMAGE_HASH_MAX_DIMENSION', 10_000, 256, 20_000),
    /** Decoding and hashing one photo may take at most this long. */
    processingTimeoutMs: intFromEnv('IMAGE_HASH_PROCESSING_TIMEOUT_MS', 10_000, 1000, 120_000),
    /** Downloading a photo from its link. */
    fetchTimeoutMs: intFromEnv('IMAGE_HASH_FETCH_TIMEOUT_MS', 10_000, 1000, 60_000),
    /** Most stored photos compared by distance for one photo (candidates come from indexed hash segments). */
    maxCandidates: intFromEnv('IMAGE_HASH_MAX_CANDIDATES', 500, 50, 10_000),
    /** Matches kept per photo. */
    maxMatches: intFromEnv('IMAGE_HASH_MAX_MATCHES', 5, 1, 50),
    /** Tries for a photo that can't be downloaded before it is marked failed. */
    maxAttempts: intFromEnv('IMAGE_HASH_MAX_ATTEMPTS', 3, 1, 10),
    /** Photos hashed per worker round. */
    batch: intFromEnv('IMAGE_HASH_WORKER_BATCH', 10, 1, 100),
    /** Photos lock while one worker hashes them. */
    lockMs: intFromEnv('IMAGE_HASH_LOCK_MS', 60_000, 5000, 600_000),
  };
};

export type ImageHashingConfig = ReturnType<typeof imageHashingConfig>;
