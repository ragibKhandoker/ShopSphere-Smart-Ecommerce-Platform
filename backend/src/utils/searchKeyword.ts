/** What makes two searches the same: capitals, extra spaces and character variants (Ａ / A) don't matter. */
export const normalizeKeyword = (keyword: string) => keyword.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
