const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface TextPart {
  text: string;
  match: boolean;
}

/**
 * Cuts a text into the parts that match a search and the rest, in order. It matches like the server does
 * (productSearch in backend/src/services/productListing.ts): what was typed as a whole anywhere, its words
 * only where a word starts.
 */
export const matchingParts = (text: string, search: string): TextPart[] => {
  const words = search.trim().split(/\s+/).filter(Boolean).map(escapeRegex);
  if (!words.length) return [{ text, match: false }];
  const whole = words.join('\\s+');
  // Longest first: "galaxy" before "gal".
  const options = [whole, ...words.sort((a, b) => b.length - a.length)].join('|');
  const found = new RegExp(`(^|[^\\p{L}\\p{N}])(${options})|${whole}`, 'giu');

  const parts: TextPart[] = [];
  let at = 0;
  for (const m of text.matchAll(found)) {
    const start = m.index + (m[1]?.length ?? 0);
    const end = m.index + m[0].length;
    if (start > at) parts.push({ text: text.slice(at, start), match: false });
    parts.push({ text: text.slice(start, end), match: true });
    at = end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), match: false });
  return parts;
};
