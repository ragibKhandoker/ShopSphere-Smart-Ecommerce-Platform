import type { SemanticQueryHints } from '@shopsphere/shared';

// Filters said in words (docs/SEMANTIC_SEARCH.md): "laptop for programming under 80,000 taka" is a search for
// "laptop for programming" with maxPrice 80000. A plain set of rules, no AI: what it reads is sent back to the
// shop as `hints`, shown as chips the shopper can remove, and a filter sent with the request always wins.
//
// Understood (any capitals, ৳ / tk / taka / bdt / টাকা or no currency, 1,000 / 50k / 1.5 lakh / ৫০০০):
//   under, below, less than, cheaper than, within, up to, at most, max, maximum, "<"   -> maxPrice
//   over, above, more than, at least, starting from, min, minimum, ">"                -> minPrice
//   between X and Y, X to Y, X - Y (with a currency or price word)                    -> both
//   in stock, available now                                                            -> inStock
// Dollar amounts ($1000, 1000 usd, 1000 dollars) are converted with SEMANTIC_USD_TO_BDT, the rate the shop sets; without
// it they are left alone, as are other currencies: the shop's prices are in taka, and a guessed rate would hide the
// right products.

const BANGLA_DIGITS = '০১২৩৪৫৬৭৮৯';
const toLatinDigits = (text: string) => text.replace(/[০-৯]/g, (d) => String(BANGLA_DIGITS.indexOf(d)));

const CURRENCY = String.raw`(?:৳|tk\.?|taka|bdt|টাকা|\$|usd|dollars?)`;
const AMOUNT = String.raw`(\d{1,3}(?:,\d{2,3})+|\d+(?:\.\d+)?)\s*(k|thousand|lakh|lac|hazar|হাজার)?`;
const MONEY = String.raw`${CURRENCY}?\s*${AMOUNT}\s*${CURRENCY}?`;
const DOLLARS = /\$|usd|dollars?/i;
const FOREIGN = /€|euros?|£|pounds?/i;

/** Taka per US dollar, when the shop set one (SEMANTIC_USD_TO_BDT). */
const usdRate = () => {
  const n = Number(process.env.SEMANTIC_USD_TO_BDT);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const UPPER = String.raw`(?:under|below|less than|cheaper than|lower than|within|up to|upto|at most|not more than|max(?:imum)?|budget(?: of)?|<=?)`;
const LOWER = String.raw`(?:over|above|more than|at least|starting (?:from|at)|min(?:imum)?|>=?)`;

const MULTIPLIERS: Record<string, number> = { k: 1000, thousand: 1000, hazar: 1000, হাজার: 1000, lakh: 100_000, lac: 100_000 };

const amount = (digits: string, unit?: string, rate = 1) => {
  const n = Number(digits.replace(/,/g, '')) * (unit ? (MULTIPLIERS[unit.toLowerCase()] ?? 1) : 1) * rate;
  return Number.isFinite(n) && n >= 0 && n <= 100_000_000 ? Math.round(n) : undefined;
};

export interface ReadQuery {
  /** The query without the words that became filters ("laptop for programming"); the query itself if nothing is left. */
  text: string;
  hints: SemanticQueryHints;
}

const tidy = (text: string) => text.replace(/\s+/g, ' ').replace(/^[\s,.;:-]+|[\s,.;:-]+$/g, '').trim();

export const readQueryHints = (query: string): ReadQuery => {
  const hints: SemanticQueryHints = {};
  let text = toLatinDigits(query);
  const cut = (match: RegExpExecArray) => {
    text = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`;
  };
  /** null: an amount that can't be read in taka (another currency, or dollars without a rate). */
  const rateOf = (match: RegExpExecArray) => {
    // With the word right after it: "under 50 euros".
    const phrase = match[0] + text.slice(match.index + match[0].length).slice(0, 10);
    return FOREIGN.test(phrase) ? null : DOLLARS.test(phrase) ? usdRate() : 1;
  };

  // A range first: "between 20k and 40k", "20,000 to 40,000 taka", "৳20000 - ৳40000".
  const range = new RegExp(String.raw`(?:between\s+|from\s+)?${MONEY}\s*(?:and|to|-|–)\s*${MONEY}`, 'i').exec(text);
  const rangeRate = range ? rateOf(range) : null;
  if (range && rangeRate !== null && (/between|from/i.test(range[0]) || new RegExp(CURRENCY, 'i').test(range[0]) || /k|lakh|lac|thousand|hazar|হাজার/i.test(range[0]))) {
    const low = amount(range[1], range[2], rangeRate);
    const high = amount(range[3], range[4], rangeRate);
    if (low !== undefined && high !== undefined && low <= high) {
      Object.assign(hints, { minPrice: low, maxPrice: high });
      cut(range);
    }
  }
  if (hints.maxPrice === undefined) {
    const upper = new RegExp(String.raw`\b${UPPER}\s*${MONEY}`, 'i').exec(text) ?? new RegExp(String.raw`(?:^|\s)${UPPER}\s*${MONEY}`, 'i').exec(text);
    const rate = upper ? rateOf(upper) : null;
    if (upper && rate !== null) {
      const n = amount(upper[1], upper[2], rate);
      if (n !== undefined) {
        hints.maxPrice = n;
        cut(upper);
      }
    }
  }
  if (hints.minPrice === undefined) {
    const lower = new RegExp(String.raw`\b${LOWER}\s*${MONEY}`, 'i').exec(text) ?? new RegExp(String.raw`(?:^|\s)${LOWER}\s*${MONEY}`, 'i').exec(text);
    const rate = lower ? rateOf(lower) : null;
    if (lower && rate !== null) {
      const n = amount(lower[1], lower[2], rate);
      if (n !== undefined && (hints.maxPrice === undefined || n <= hints.maxPrice)) {
        hints.minPrice = n;
        cut(lower);
      }
    }
  }
  const stock = /\b(?:in stock|available now|ready stock)\b/i.exec(text);
  if (stock) {
    hints.inStock = true;
    cut(stock);
  }
  // Words left dangling by a cut: "phones that cost under 20k" -> "phones".
  const left = tidy(text.replace(/\b(?:that|which)?\s*(?:costs?|priced|price|for)?\s*$/i, ''));
  return { text: left.length >= 2 ? left : tidy(query), hints };
};
