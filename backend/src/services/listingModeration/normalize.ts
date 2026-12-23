// Text normalisation and matching for listing moderation (docs/LISTING_MODERATION.md). Pure functions.
//
// Two forms of a text are read:
//   plain  – NFKC, lower case, invisible characters removed, spaces collapsed (phrases, links, phone numbers);
//   folded – plain, plus common evasions undone: l33t letters inside words (c0caine), letters spaced out with dots
//            or dashes (f.u.c.k), and a letter repeated three or more times (fuuuck). Keyword rules read both.
// Bangla (Bengali script) is NFC-normalised and has ZWJ/ZWNJ removed; its keywords also match inflected forms
// (মাগির, খুনের), since Bangla adds case endings to the word itself.

const INVISIBLE = /[\u00AD\u200B-\u200F\u2060\uFEFF]/g;
const BENGALI = /[\u0980-\u09FF]/;
const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i', '|': 'l' };

export const plainText = (text: string) =>
  String(text ?? '')
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    // Bangla digits (০-৯) as 0-9: phone numbers and prices are often written with them.
    .replace(/[\u09E6-\u09EF]/g, (d) => String(d.charCodeAt(0) - 0x09e6))
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** Undoes l33t inside a word that has letters and l33t characters both (so "4k" and "i5" stay as they are... mostly). */
const unLeet = (word: string) => {
  if (!/[a-z]/.test(word) || !/[013457@$!|]/.test(word) || /^\d/.test(word)) return word;
  // Model numbers (s24, a54, rtx4090): letters then digits only. Left alone.
  if (/^[a-z]{1,4}\d+$/.test(word)) return word;
  return word.replace(/[013457@$!|]/g, (c) => LEET[c] ?? c);
};

export const foldText = (text: string) => {
  let s = plainText(text);
  // f.u.c.k  f-u-c-k  f u c k (three or more single letters)
  s = s.replace(/(?<![\p{L}\p{N}])(?:\p{L}[.\-_*\s]){2,}\p{L}(?![\p{L}\p{N}])/gu, (m) => m.replace(/[.\-_*\s]/g, ''));
  s = s
    .split(' ')
    .map((w) => unLeet(w))
    .join(' ');
  // fuuuck → fuck, coooocaine → cocaine (runs of 3+; "coffee" keeps its double letters)
  s = s.replace(/(\p{L})\1{2,}/gu, '$1');
  return s;
};

export const isBengali = (text: string) => BENGALI.test(text);

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const compiled = new Map<string, RegExp>();

/**
 * A keyword as a regular expression. Words match whole (`gun` not in `begun`); spaces and dashes inside a phrase match
 * any separator. A trailing `*` matches the beginning of a word (`counterfeit*`). Bangla keywords match inflections.
 */
export const keywordRegex = (keyword: string) => {
  const key = keyword.trim();
  const hit = compiled.get(key);
  if (hit) return hit;
  const prefix = key.endsWith('*');
  const body = plainText(prefix ? key.slice(0, -1) : key);
  const pattern = body
    .split(/[\s\-_]+/)
    .filter(Boolean)
    .map(escapeRegex)
    .join('[\\s\\-_.]*');
  const bangla = isBengali(body);
  const left = bangla ? '(?<![\\p{L}\\p{M}])' : '(?<![\\p{L}\\p{N}])';
  const right = prefix || bangla ? '' : '(?![\\p{L}\\p{N}])';
  const re = new RegExp(`${left}${pattern}${right}`, 'giu');
  if (compiled.size > 5000) compiled.clear();
  compiled.set(key, re);
  return re;
};

export interface TermMatch {
  term: string;
  index: number;
  text: string;
  /** Found only after undoing evasions (l33t, spacing, repeats). */
  obfuscated: boolean;
}

/** Every keyword found in the text (plain, then folded), at most `max`. */
export const findTerms = (text: string, terms: readonly string[], max = 20): TermMatch[] => {
  if (!text || !terms.length) return [];
  const plain = plainText(text);
  const folded = foldText(text);
  const out: TermMatch[] = [];
  for (const term of terms) {
    if (!term.trim()) continue;
    const re = keywordRegex(term);
    re.lastIndex = 0;
    let m = re.exec(plain);
    if (m) {
      out.push({ term, index: m.index, text: plain, obfuscated: false });
    } else if (folded !== plain) {
      re.lastIndex = 0;
      m = re.exec(folded);
      if (m) out.push({ term, index: m.index, text: folded, obfuscated: true });
    }
    re.lastIndex = 0;
    if (out.length >= max) break;
  }
  return out;
};

/** How many times a keyword occurs (plain text). */
export const countTerm = (text: string, term: string) => {
  const re = keywordRegex(term);
  re.lastIndex = 0;
  return (plainText(text).match(re) ?? []).length;
};

/** Is one of these phrases within `window` characters of the position? */
export const nearAny = (text: string, index: number, phrases: readonly string[], window = 40) => {
  if (!phrases.length) return null;
  const slice = text.slice(Math.max(0, index - window), index + window);
  return phrases.find((p) => {
    const re = keywordRegex(p);
    re.lastIndex = 0;
    const found = re.test(slice);
    re.lastIndex = 0;
    return found;
  }) ?? null;
};

// ---------- Tokens & similarity ----------

const STOP = new Set(
  'a an and are as at be by for from has have in is it its of on or that the this to was were will with your you our we new best'.split(' '),
);

export const tokens = (text: string) => plainText(text).match(/[\p{L}\p{N}]+/gu) ?? [];

export const contentTokens = (text: string) => tokens(text).filter((t) => t.length > 1 && !STOP.has(t));

/** |A ∩ B| / |A ∪ B| of the two word sets; 1 for two empty texts. */
export const jaccard = (a: string, b: string) => {
  const x = new Set(contentTokens(a));
  const y = new Set(contentTokens(b));
  if (!x.size && !y.size) return 1;
  let shared = 0;
  for (const t of x) if (y.has(t)) shared++;
  return shared / (x.size + y.size - shared);
};

const trigrams = (text: string) => {
  const s = ` ${plainText(text).replace(/[^\p{L}\p{N} ]/gu, '')} `;
  const grams = new Map<string, number>();
  for (let i = 0; i < s.length - 2; i++) {
    const g = s.slice(i, i + 3);
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  return grams;
};

/** Sørensen–Dice over character trigrams: 1 = the same text, robust to small spelling changes. */
export const textSimilarity = (a: string, b: string) => {
  const x = trigrams(a);
  const y = trigrams(b);
  let total = 0;
  let shared = 0;
  for (const [g, n] of x) {
    total += n;
    shared += Math.min(n, y.get(g) ?? 0);
  }
  for (const n of y.values()) total += n;
  return total ? (2 * shared) / total : 1;
};

/** The sentences of a text, normalised, for spotting repeats. */
export const sentences = (text: string) =>
  plainText(text)
    .split(/[.!?।\n]+/u)
    .map((s) => s.replace(/[^\p{L}\p{N} ]/gu, '').trim())
    .filter((s) => s.split(' ').length >= 4);

/** A short excerpt around a position, for admins (never sent to sellers). */
export const excerpt = (text: string, index: number, length = 120) => {
  const start = Math.max(0, index - 30);
  const out = text.slice(start, start + length).trim();
  return `${start > 0 ? '…' : ''}${out}${start + length < text.length ? '…' : ''}`;
};

// ---------- Links & contact details ----------

export interface FoundLink {
  url: string;
  host: string;
}

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'()]+|\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|net|org|info|biz|xyz|top|shop|store|online|site|link|click|io|co|me|ly|gl|gd|at|cc|in|bd|ru|cn|tk|ml|ga|cf|gq)(?:\/[^\s<>"'()]*)?/gi;

export const findLinks = (text: string): FoundLink[] => {
  const out: FoundLink[] = [];
  for (const m of plainText(text).matchAll(URL_RE)) {
    const raw = m[0].replace(/[.,;:!?)]+$/, '');
    // Emails are contact details, not links.
    if (m.index && text.normalize('NFKC').toLowerCase()[m.index - 1] === '@') continue;
    let host = raw.replace(/^https?:\/\//, '').split(/[/?#:]/)[0];
    host = host.replace(/^www\./, '');
    if (host) out.push({ url: raw, host });
  }
  return out;
};

/** host is the domain or one of its subdomains. */
export const hostMatches = (host: string, domain: string) => {
  const d = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '');
  return Boolean(d) && (host === d || host.endsWith(`.${d}`));
};

export const PHONE_RE = /(?:\+?880[\s-]?|\b0)1[3-9]\d{2}[\s-]?\d{6}\b|\+\d{1,3}[\s-]?\d{3,4}[\s-]?\d{3,4}[\s-]?\d{3,4}\b/g;
export const EMAIL_RE = /\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi;
