// Image hashing (docs/COPIED_PHOTOS.md): the fingerprints copied-photo detection compares.
//
//   SHA-256  of the file's bytes: the same file, byte for byte. Never used to judge similarity.
//   pHash    perceptual hash: low frequencies of the picture (DCT). Survives resizing, re-compression, a new format,
//            small brightness / contrast changes.
//   dHash    difference hash: whether each pixel is brighter than its right-hand neighbour. A second, structural
//            signal; it can disagree with pHash, so both are kept.
//   crops    pHashes of 10 regions (centre 90 % and 80 %, four 85 % corners, each side cut by 15 %): a slightly cropped
//            copy of a photo looks like one of these regions of the original, and the other way round.
//
// Every photo is decoded once by Sharp (EXIF orientation applied, transparency flattened onto white, greyscale,
// squeezed to a 256×256 grid); all hashes are computed from that grid here. Centre and corner regions of the squeezed
// grid are the same as the squeezed regions of the original, because scaling each axis separately keeps proportions
// along that axis. The original file is never changed.
//
// Hashes are hex strings (16 characters for 64 bits). Distances use BigInt: 64-bit values don't fit in a Number.

import crypto from 'node:crypto';
import sharp from 'sharp';
import { imageHashingConfig, type ImageHashingConfig } from '../../config/imageHashing.ts';
import { readImageInfo, type ImageFormat } from '../../utils/imageInfo.ts';

// Sharp keeps decoded images in a cache meant for repeated transformations; hashing reads each photo once.
sharp.cache(false);

/** A photo that can't be hashed: not a real JPG / PNG / WEBP, too large, corrupt, or too slow to decode. */
export class ImageHashError extends Error {
  code: 'unsupported' | 'too_large' | 'dimensions' | 'corrupt' | 'timeout';
  constructor(code: ImageHashError['code'], message: string) {
    super(message);
    this.name = 'ImageHashError';
    this.code = code;
  }
}

export interface ImageFingerprint {
  sha256: string;
  phash: string;
  dhash: string;
  /** pHashes of the crop regions, in CROP_REGIONS order. */
  cropHashes: string[];
  /** Indexed segments of the hashes: the candidates of a search share at least one (see segments()). */
  buckets: string[];
  hashSize: number;
  width: number;
  height: number;
  format: ImageFormat;
  bytes: number;
  /** Too little detail (a plain colour, a near-empty picture) to compare by appearance: only SHA-256 is used. */
  lowDetail: boolean;
}

const GRID = 256;
/** Standard deviation of the 32×32 greyscale picture under which it has too little detail to hash meaningfully. */
const LOW_DETAIL_STDEV = 5;

export const CROP_REGIONS = [
  { name: 'centre-90', x: 0.05, y: 0.05, w: 0.9, h: 0.9 },
  { name: 'centre-80', x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
  { name: 'top-left-85', x: 0, y: 0, w: 0.85, h: 0.85 },
  { name: 'top-right-85', x: 0.15, y: 0, w: 0.85, h: 0.85 },
  { name: 'bottom-left-85', x: 0, y: 0.15, w: 0.85, h: 0.85 },
  { name: 'bottom-right-85', x: 0.15, y: 0.15, w: 0.85, h: 0.85 },
  // One side cut off (a shop name or a border trimmed away).
  { name: 'left-85', x: 0, y: 0, w: 0.85, h: 1 },
  { name: 'right-85', x: 0.15, y: 0, w: 0.85, h: 1 },
  { name: 'top-85', x: 0, y: 0, w: 1, h: 0.85 },
  { name: 'bottom-85', x: 0, y: 0.15, w: 1, h: 0.85 },
] as const;

// ---------- Bits ----------

const POPCOUNT_8 = Uint8Array.from({ length: 256 }, (_, i) => {
  let n = 0;
  for (let v = i; v; v >>= 1) n += v & 1;
  return n;
});

/** Bits that differ between two hex hashes of the same length. */
export const hammingDistance = (a: string, b: string): number => {
  if (a.length !== b.length || !a.length) throw new Error('Hashes of different sizes can’t be compared');
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let n = 0;
  while (x > 0n) {
    n += POPCOUNT_8[Number(x & 0xffn)];
    x >>= 8n;
  }
  return n;
};

/** A list of bits (most significant first) as a zero-padded hex string. */
export const bitsToHex = (bits: readonly boolean[]) => {
  let v = 0n;
  for (const bit of bits) v = (v << 1n) | (bit ? 1n : 0n);
  return v.toString(16).padStart(Math.ceil(bits.length / 4), '0');
};

/**
 * The hash cut into 8 equal segments ("p3:a7" = segment 3 of a pHash). Two hashes within 7 bits of each other always
 * share at least one segment (pigeonhole: 8 segments, at most 7 of them can differ), so segments are a cheap,
 * indexable first filter; the exact distance is then computed on those candidates only.
 */
export const segments = (prefix: 'p' | 'd', hex: string) => {
  const step = hex.length / 8;
  return Array.from({ length: 8 }, (_, i) => `${prefix}${i}:${hex.slice(i * step, (i + 1) * step)}`);
};

// ---------- Pixels ----------

/** Summed-area table of a w×h grid: any rectangle's sum in four lookups. */
const integral = (grid: Float64Array, w: number, h: number) => {
  const sat = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += grid[y * w + x];
      sat[(y + 1) * (w + 1) + x + 1] = sat[y * (w + 1) + x + 1] + row;
    }
  }
  return sat;
};

/** Averages the region (rx, ry, rw, rh) of the grid down to dw×dh cells. */
const shrink = (sat: Float64Array, w: number, region: { x: number; y: number; w: number; h: number }, dw: number, dh: number) => {
  const out = new Float64Array(dw * dh);
  const stride = w + 1;
  for (let j = 0; j < dh; j++) {
    const y0 = region.y + Math.floor((j * region.h) / dh);
    const y1 = Math.max(y0 + 1, region.y + Math.floor(((j + 1) * region.h) / dh));
    for (let i = 0; i < dw; i++) {
      const x0 = region.x + Math.floor((i * region.w) / dw);
      const x1 = Math.max(x0 + 1, region.x + Math.floor(((i + 1) * region.w) / dw));
      const sum = sat[y1 * stride + x1] - sat[y0 * stride + x1] - sat[y1 * stride + x0] + sat[y0 * stride + x0];
      out[j * dw + i] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return out;
};

const cosTables = new Map<string, Float64Array>();
/** cos((2x + 1) u π / 2n) for u < keep, x < n. */
const cosTable = (n: number, keep: number) => {
  const key = `${n}:${keep}`;
  let t = cosTables.get(key);
  if (!t) {
    t = new Float64Array(keep * n);
    for (let u = 0; u < keep; u++) for (let x = 0; x < n; x++) t[u * n + x] = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * n));
    cosTables.set(key, t);
  }
  return t;
};

/**
 * pHash of an n×n greyscale block (n = 4 × hashSize): the top-left hashSize × hashSize coefficients of its 2-D DCT,
 * each bit set when the coefficient is above their median (the DC term, the average brightness, left out of the
 * median so brightness shifts don't move it).
 */
export const phashOf = (block: Float64Array, n: number, hashSize: number) => {
  const c = cosTable(n, hashSize);
  // Rows first, then columns (the DCT is separable).
  const rows = new Float64Array(n * hashSize);
  for (let y = 0; y < n; y++) {
    for (let u = 0; u < hashSize; u++) {
      let s = 0;
      for (let x = 0; x < n; x++) s += c[u * n + x] * block[y * n + x];
      rows[y * hashSize + u] = s;
    }
  }
  const coeffs = new Float64Array(hashSize * hashSize);
  for (let v = 0; v < hashSize; v++) {
    for (let u = 0; u < hashSize; u++) {
      let s = 0;
      for (let y = 0; y < n; y++) s += c[v * n + y] * rows[y * hashSize + u];
      coeffs[v * hashSize + u] = s;
    }
  }
  const ac = Array.from(coeffs.subarray(1)).sort((a, b) => a - b);
  const median = (ac[(ac.length - 1) >> 1] + ac[ac.length >> 1]) / 2;
  return bitsToHex(Array.from(coeffs, (v) => v > median));
};

/** dHash of a (hashSize + 1) × hashSize block: is each pixel darker than the one to its right? */
export const dhashOf = (block: Float64Array, hashSize: number) => {
  const w = hashSize + 1;
  const bits: boolean[] = [];
  for (let y = 0; y < hashSize; y++) for (let x = 0; x < hashSize; x++) bits.push(block[y * w + x] < block[y * w + x + 1]);
  return bitsToHex(bits);
};

const stdev = (values: Float64Array) => {
  let sum = 0;
  for (const v of values) sum += v;
  const mean = sum / values.length;
  let sq = 0;
  for (const v of values) sq += (v - mean) ** 2;
  return Math.sqrt(sq / values.length);
};

// ---------- Decoding ----------

const withTimeout = <T>(promise: Promise<T>, ms: number) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new ImageHashError('timeout', 'The photo took too long to process')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
};

/**
 * Checks the bytes are a real JPG / PNG / WEBP within the limits, then decodes it to the normalised greyscale grid.
 * The file's name, extension and declared type are never looked at.
 */
const normalisedGrid = async (buffer: Buffer, cfg: ImageHashingConfig) => {
  if (!buffer.length) throw new ImageHashError('corrupt', 'The photo is empty');
  if (buffer.length > cfg.maxFileSize) throw new ImageHashError('too_large', `The photo is larger than ${Math.round(cfg.maxFileSize / 1024 / 1024)} MB`);
  // The file's real type, from its first bytes (the extension and Content-Type are only claims).
  const info = readImageInfo(buffer);
  if (!info) throw new ImageHashError('unsupported', 'The file isn’t a JPG, PNG or WEBP image');
  // Checked from the header before anything is decoded: a small file can claim a huge picture (decompression bomb).
  if (info.width < 1 || info.height < 1 || info.width > cfg.maxDimension || info.height > cfg.maxDimension) {
    throw new ImageHashError('dimensions', `The photo is ${info.width}×${info.height}; the largest allowed side is ${cfg.maxDimension}px`);
  }
  const limitInputPixels = Math.min(cfg.maxDimension * cfg.maxDimension, 100_000_000);
  const seconds = Math.max(1, Math.ceil(cfg.processingTimeoutMs / 1000));
  try {
    const { data, info: out } = await withTimeout(
      sharp(buffer, { limitInputPixels, failOn: 'error', sequentialRead: true, animated: false })
        .timeout({ seconds })
        .rotate() // EXIF orientation: a photo taken sideways is compared the right way up
        .flatten({ background: { r: 255, g: 255, b: 255 } }) // transparency: as it shows on the white product page
        .toColourspace('srgb')
        .greyscale()
        .resize(GRID, GRID, { fit: 'fill', kernel: 'lanczos3' })
        .raw()
        .toBuffer({ resolveWithObject: true }),
      cfg.processingTimeoutMs,
    );
    const grid = new Float64Array(GRID * GRID);
    for (let i = 0; i < grid.length; i++) grid[i] = data[i * out.channels];
    return { grid, info };
  } catch (err) {
    if (err instanceof ImageHashError) throw err;
    const message = (err as Error).message ?? '';
    if (/timeout/i.test(message)) throw new ImageHashError('timeout', 'The photo took too long to process');
    if (/pixel limit/i.test(message)) throw new ImageHashError('dimensions', 'The photo has too many pixels');
    throw new ImageHashError('corrupt', 'The photo is damaged or can’t be read');
  }
};

/** All fingerprints of one photo, from its original bytes. Throws ImageHashError for photos that can't be hashed. */
export const fingerprintImage = async (buffer: Buffer, cfg: ImageHashingConfig = imageHashingConfig()): Promise<ImageFingerprint> => {
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const { grid, info } = await normalisedGrid(buffer, cfg);
  const n = cfg.hashSize * 4;
  const sat = integral(grid, GRID, GRID);
  const whole = { x: 0, y: 0, w: GRID, h: GRID };

  const block = shrink(sat, GRID, whole, n, n);
  const phash = phashOf(block, n, cfg.hashSize);
  const dhash = dhashOf(shrink(sat, GRID, whole, cfg.hashSize + 1, cfg.hashSize), cfg.hashSize);
  const cropHashes = CROP_REGIONS.map((r) => {
    const region = { x: Math.round(r.x * GRID), y: Math.round(r.y * GRID), w: Math.round(r.w * GRID), h: Math.round(r.h * GRID) };
    return phashOf(shrink(sat, GRID, region, n, n), n, cfg.hashSize);
  });
  const lowDetail = stdev(shrink(sat, GRID, whole, 32, 32)) < LOW_DETAIL_STDEV;

  return {
    sha256,
    phash,
    dhash,
    cropHashes,
    // A low-detail photo gets no perceptual segments: it would match every other plain picture.
    buckets: lowDetail ? [] : [...new Set([...segments('p', phash), ...cropHashes.flatMap((h) => segments('p', h)), ...segments('d', dhash)])],
    hashSize: cfg.hashSize,
    width: info.width,
    height: info.height,
    format: info.format,
    bytes: buffer.length,
    lowDetail,
  };
};

// ---------- Comparing ----------

export type MatchLevel = 'exact' | 'high' | 'potential';
export type MatchMethod = 'sha256' | 'phash' | 'dhash' | 'crop';

export interface Comparable {
  sha256: string;
  phash: string;
  dhash: string;
  cropHashes: string[];
  lowDetail: boolean;
}

export interface Comparison {
  level: MatchLevel;
  method: MatchMethod;
  matchedBy: MatchMethod[];
  /** 0-100. */
  score: number;
  phashDistance: number | null;
  dhashDistance: number | null;
  cropDistance: number | null;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
/** 100 is only for the same file: equal hashes of a compressed or converted copy are very sure, not certain. */
const similarity = (n: number) => Math.min(99.9, round1(n));

/**
 * Compares two photos. null: not similar enough to report.
 *
 *   exact      same SHA-256 (the same file).
 *   high       pHash within IMAGE_HASH_HIGH_DISTANCE and dHash within IMAGE_DHASH_MAX_DISTANCE (both agree), or a crop
 *              match within 3 bits.
 *   potential  both hashes within their maximum distance, or only one of them within IMAGE_HASH_SINGLE_SIGNAL_DISTANCE,
 *              or a crop match within IMAGE_HASH_CROP_MAX_DISTANCE. One signal alone never makes more than "potential".
 *
 * Score: 100 for the same file only; otherwise 100 × (1 − weighted distance / bits), at most 99.9, lowered for
 * single-signal and crop matches. A real measurement, never a fixed number.
 */
export const comparePhotos = (a: Comparable, b: Comparable, cfg: ImageHashingConfig = imageHashingConfig()): Comparison | null => {
  if (a.sha256 === b.sha256) {
    return { level: 'exact', method: 'sha256', matchedBy: ['sha256'], score: 100, phashDistance: 0, dhashDistance: 0, cropDistance: null };
  }
  // A plain picture says nothing about where it came from.
  if (a.lowDetail || b.lowDetail || a.phash.length !== b.phash.length) return null;
  const bits = a.phash.length * 4;
  const p = hammingDistance(a.phash, b.phash);
  const d = hammingDistance(a.dhash, b.dhash);
  const pOk = p <= cfg.phashMaxDistance;
  const dOk = d <= cfg.dhashMaxDistance;

  if (pOk && dOk) {
    const level: MatchLevel = p <= cfg.highDistance ? 'high' : 'potential';
    return { level, method: 'phash', matchedBy: ['phash', 'dhash'], score: similarity(100 * (1 - (0.6 * p + 0.4 * d) / bits)), phashDistance: p, dhashDistance: d, cropDistance: null };
  }
  if ((pOk && p <= cfg.singleSignalDistance) || (dOk && d <= cfg.singleSignalDistance)) {
    const method: MatchMethod = pOk ? 'phash' : 'dhash';
    return { level: 'potential', method, matchedBy: [method], score: round1(90 * (1 - Math.min(p, d) / bits)), phashDistance: p, dhashDistance: d, cropDistance: null };
  }

  // A crop of one is the other: each photo's whole pHash against the other's region pHashes.
  let crop = Infinity;
  for (const h of b.cropHashes) if (h.length === a.phash.length) crop = Math.min(crop, hammingDistance(a.phash, h));
  for (const h of a.cropHashes) if (h.length === b.phash.length) crop = Math.min(crop, hammingDistance(h, b.phash));
  if (crop <= cfg.cropMaxDistance) {
    return { level: crop <= 3 ? 'high' : 'potential', method: 'crop', matchedBy: ['crop'], score: round1(95 * (1 - crop / bits)), phashDistance: p, dhashDistance: d, cropDistance: crop };
  }
  return null;
};
