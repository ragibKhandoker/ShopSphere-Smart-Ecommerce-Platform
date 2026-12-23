// The optional AI moderation provider (docs/LISTING_MODERATION.md): OpenAI's moderation endpoint for text and photos.
// Called only by the background worker, never while a seller waits. A provider failure never publishes a listing:
// the worker retries, then decides with the deterministic rules alone (risky listings go to review).

import fs from 'node:fs/promises';
import path from 'node:path';
import { listingModerationConfig } from '../../config/listingModeration.ts';
import { uploadConfig } from '../../config/uploadConfig.ts';
import type { ListingImage, ListingInput, ProviderScore } from './engine.ts';

export class ProviderError extends Error {
  /** Worth trying again later: timeouts, rate limits, the provider's own errors. */
  transient: boolean;
  constructor(message: string, transient: boolean) {
    super(message);
    this.name = 'ProviderError';
    this.transient = transient;
  }
}

export interface ModerationProvider {
  name: string;
  moderateText(text: string): Promise<ProviderScore[]>;
  moderateImages(images: ListingImage[]): Promise<ProviderScore[]>;
}

/** The text the provider reads: what customers would read. */
export const providerText = (l: ListingInput) =>
  [l.title, l.brand, l.shortDescription, l.description, l.highlights.join('. '), l.tags.join(', ')].filter(Boolean).join('\n').slice(0, 10_000);

const MIME_BY_MAGIC: [string, (b: Buffer) => boolean][] = [
  ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/png', (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['image/webp', (b) => b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP'],
  ['image/gif', (b) => b.subarray(0, 3).toString('ascii') === 'GIF'],
];

/**
 * A photo as the provider can read it: a public https URL as it is; a photo stored on this server read from disk and
 * sent as a data URL, after checking from its bytes (never its name) that it really is an image. null: skipped.
 */
export const imageInput = async (img: ListingImage, maxBytes: number): Promise<string | null> => {
  if (img.provider === 'local') {
    const name = path.basename(img.publicId || img.url.split('/').pop() || '');
    if (!name) return null;
    const dir = uploadConfig().localDir;
    const file = path.join(dir, name);
    if (!file.startsWith(dir)) return null;
    try {
      const stat = await fs.stat(file);
      if (!stat.isFile() || stat.size > maxBytes) return null;
      const bytes = await fs.readFile(file);
      const mime = MIME_BY_MAGIC.find(([, test]) => test(bytes))?.[0];
      return mime ? `data:${mime};base64,${bytes.toString('base64')}` : null;
    } catch {
      return null;
    }
  }
  return /^https:\/\//i.test(img.url) ? img.url : null;
};

const scoresOf = (body: unknown): ProviderScore[] => {
  const results = (body as { results?: { category_scores?: Record<string, number> }[] })?.results;
  if (!Array.isArray(results) || !results.length) throw new ProviderError('The provider sent an unexpected answer', true);
  // Several inputs: the highest score of each category across them.
  const best = new Map<string, number>();
  for (const r of results) for (const [name, score] of Object.entries(r.category_scores ?? {})) best.set(name, Math.max(best.get(name) ?? 0, Number(score) || 0));
  return [...best.entries()].map(([name, score]) => ({ name, score }));
};

export const openAiProvider = (): ModerationProvider => {
  const call = async (input: unknown) => {
    const c = listingModerationConfig();
    let res: Response;
    try {
      res = await fetch(`${c.baseUrl}/moderations`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${c.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: c.model, input }),
        signal: AbortSignal.timeout(c.timeoutMs),
      });
    } catch (err) {
      const name = (err as Error)?.name;
      throw new ProviderError(name === 'TimeoutError' || name === 'AbortError' ? 'The provider timed out' : 'The provider could not be reached', true);
    }
    if (!res.ok) {
      // Never the provider's own message: it can echo the request.
      throw new ProviderError(`The provider answered ${res.status}`, res.status === 429 || res.status >= 500);
    }
    return scoresOf(await res.json().catch(() => null));
  };
  return {
    name: 'openai',
    moderateText: (text) => call(text),
    moderateImages: async (images) => {
      const c = listingModerationConfig();
      const inputs = (await Promise.all(images.slice(0, c.maxImages).map((img) => imageInput(img, c.maxImageBytes)))).filter((u): u is string => Boolean(u));
      if (!inputs.length) return [];
      return call(inputs.map((url) => ({ type: 'image_url', image_url: { url } })));
    },
  };
};

let override: ModerationProvider | null = null;

/** Tests: a stand-in provider (null: back to the configured one). */
export const setModerationProvider = (p: ModerationProvider | null) => {
  override = p;
};

/** The configured provider, or null when only the deterministic rules run. */
export const moderationProvider = (): ModerationProvider | null => {
  if (override) return override;
  return listingModerationConfig().provider === 'openai' ? openAiProvider() : null;
};
