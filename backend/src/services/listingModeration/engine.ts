// The listing moderation engine (docs/LISTING_MODERATION.md): pure functions, no database. Given a listing, the rules
// and what the database knows (context.ts), it returns the hits and the decision. listing-moderation.service.ts runs it
// for product saves; the background worker runs it again with the AI provider's results.
//
// Decision order (decide):
//   1. any hit whose applied action is `reject`  → rejected
//   2. any `review`                               → pending_review
//   3. any `flag`                                 → flagged (published with a warning when manual review is off)
//   4. a risk score over the auto-approve threshold → flagged (the same)
//   5. otherwise                                  → approved (low findings are kept as warnings)
// A critical rule's rejection is never outweighed by a low score; it can only be softened by its own context checks
// (a book or a toy, a word only in the description, low confidence), and then it goes to review, never to approval.

import type {
  AiFindingType,
  AiReview,
  AiReviewFinding,
  ModerationAction,
  ModerationAnalyzer,
  ModerationCategory,
  ModerationDecision,
  ModerationField,
  ModerationHit,
  ModerationRequirements,
  PriceAnalysis,
  PriceAnalysisDetails,
  ModerationSeverity,
  ModerationStatus,
  SellerModerationReason,
} from '@shopsphere/shared';
import {
  EMAIL_RE,
  PHONE_RE,
  contentTokens,
  excerpt,
  findLinks,
  findTerms,
  foldText,
  hostMatches,
  keywordRegex,
  nearAny,
  plainText,
  sentences,
  textSimilarity,
  tokens,
} from './normalize.ts';

// ---------- Inputs ----------

export interface ListingImage {
  url: string;
  provider: string;
  publicId: string;
}

export interface ListingInput {
  title: string;
  brand: string;
  category: string;
  subcategory: string;
  sku: string;
  shortDescription: string;
  description: string;
  highlights: string[];
  tags: string[];
  price: number;
  oldPrice: number | null;
  images: ListingImage[];
}

/** A rule as the engine reads it (the ModerationRule document, lean). */
export interface RuleConfig {
  ruleId: string;
  name: string;
  category: ModerationCategory;
  severity: ModerationSeverity;
  detectionType: 'keywords' | 'pattern' | 'builtin';
  analyzer?: ModerationAnalyzer | null;
  keywords: string[];
  patterns: string[];
  exceptions: string[];
  productTypes: string[];
  contextCategories: string[];
  fields: ModerationField[];
  threshold: number;
  action: ModerationAction;
  enabled: boolean;
  archived?: boolean;
  policyReference: string;
  sellerMessage: string;
  requirements?: ModerationRequirements | null;
}

export interface SimilarListing {
  id: string;
  title: string;
  description: string;
  brand: string;
  category: string;
  sku: string;
}

/** One category score from the AI provider (0-1). */
export interface ProviderScore {
  name: string;
  score: number;
}

export interface EngineContext {
  /** The product's category and those above it (slugs), for context categories and product types. */
  categoryPath: string[];
  /** The seller's other listings in the same category. */
  sellerListings: SimilarListing[];
  /** Other sellers' listings with exactly the same long description. */
  copiedCount: number;
  /** The median price of the category's listed products; null with fewer than 10. */
  categoryMedian: number | null;
  /** Copied-photo detection: matches of the listing's photos; undefined = not checked (yet). */
  photoMatches?: PhotoMatchFinding[];
  /**
   * Odd-price detection (docs/PRICE_ANOMALY.md): the price analysis; undefined = not analysed (turned off, or not a
   * check of a seller's save). While it is there, FRAUD-PRICE leaves the price to it.
   */
  priceAnalysis?: PriceAnalysis & { details: PriceAnalysisDetails; explained: boolean; mediumScore: number; highScore: number; allowMediumWithExplanation: boolean };
  /** Provider results: undefined = not asked (yet); null = asked and failed. */
  aiText?: ProviderScore[] | null;
  aiImages?: ProviderScore[] | null;
  /** AI product review (docs/AI_MODERATION_QUEUE.md): undefined = not asked (yet); null = asked and failed. */
  aiReview?: AiReview | null;
}

/** One photo of the listing that matched an existing photo (services/imageHashing/copied-photo-detection.service.ts). */
export interface PhotoMatchFinding {
  /** 1-based position of the photo in the listing. */
  photo: number;
  level: 'exact' | 'high' | 'potential';
  relation: 'own' | 'other_seller' | 'store';
  method: 'sha256' | 'phash' | 'dhash' | 'crop';
  /** 0-100. */
  score: number;
  /** pHash distance (crop distance for crop matches; 0 for the same file). */
  distance: number | null;
  matchedProductId: string;
  matchId: string;
}

/** Analyzers whose answers come from the background worker, not from the listing's text. */
export const ASYNC_ANALYZERS = new Set<ModerationAnalyzer>(['ai_text', 'ai_image', 'copied_photo', 'own_photo_duplicate', 'ai_review', 'ai_category_mismatch']);
export const REVIEW_ANALYZERS = new Set<ModerationAnalyzer>(['ai_review', 'ai_category_mismatch']);
export const PHOTO_ANALYZERS = new Set<ModerationAnalyzer>(['copied_photo', 'own_photo_duplicate']);
export const isAsyncRule = (r: { analyzer?: ModerationAnalyzer | null }) => Boolean(r.analyzer && ASYNC_ANALYZERS.has(r.analyzer));

export const emptyContext = (): EngineContext => ({ categoryPath: [], sellerListings: [], copiedCount: 0, categoryMedian: null });

export interface EngineConfig {
  autoApproveThreshold: number;
  manualReviewEnabled: boolean;
}

// ---------- Findings ----------

interface Finding {
  field: ModerationField | null;
  confidence: number;
  reason: string;
  evidence: string;
  category?: ModerationCategory;
  severity?: ModerationSeverity;
  /** Why the rule's action is softened one step (e.g. the seller explained an unusual price). */
  soften?: string;
}

const FIELD_CONFIDENCE: Record<ModerationField, number> = {
  title: 1,
  brand: 0.9,
  tags: 0.9,
  sku: 0.8,
  category: 0.9,
  highlights: 0.8,
  description: 0.7,
  price: 1,
  images: 1,
};

/** The product's identity: where a banned word means the product *is* that thing. */
const IDENTITY_FIELDS = new Set<ModerationField>(['title', 'tags', 'brand', 'category']);

export const fieldText = (l: ListingInput, field: ModerationField): string => {
  switch (field) {
    case 'title':
      return l.title;
    case 'brand':
      return l.brand;
    case 'category':
      return [l.category, l.subcategory].filter(Boolean).join(' ');
    case 'description':
      return [l.shortDescription, l.description].filter(Boolean).join('\n');
    case 'highlights':
      return l.highlights.join('\n');
    case 'tags':
      return l.tags.join(', ');
    case 'sku':
      return l.sku;
    default:
      return '';
  }
};

const TEXT_FIELDS: ModerationField[] = ['title', 'brand', 'category', 'description', 'highlights', 'tags', 'sku'];
const fieldsOf = (rule: RuleConfig) => (rule.fields.length ? rule.fields : TEXT_FIELDS).filter((f) => f !== 'price' && f !== 'images');

const short = (s: string, n = 120) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// ---------- Keyword & pattern rules ----------

const keywordFindings = (l: ListingInput, rule: RuleConfig): Finding[] => {
  const out: Finding[] = [];
  for (const field of fieldsOf(rule)) {
    const text = fieldText(l, field);
    if (!text) continue;
    const matches = findTerms(text, rule.keywords).filter((m) => !nearAny(m.text, m.index, rule.exceptions));
    if (!matches.length) continue;
    // Several matches in one field make it more certain: an isolated word is weak evidence.
    const confidence = Math.min(1, FIELD_CONFIDENCE[field] + 0.15 * (matches.length - 1));
    const first = matches[0];
    out.push({
      field,
      confidence,
      reason: `${matches.length === 1 ? 'A listed term' : `${matches.length} listed terms`} in the ${field}${first.obfuscated ? ', written to avoid detection' : ''}.`,
      evidence: `“${first.term}”: ${excerpt(first.text, first.index)}`,
    });
  }
  return out;
};

const patternCache = new Map<string, RegExp | null>();
export const compilePattern = (source: string): RegExp | null => {
  if (patternCache.has(source)) return patternCache.get(source)!;
  let re: RegExp | null = null;
  try {
    re = new RegExp(source, 'iu');
  } catch {
    re = null;
  }
  if (patternCache.size > 2000) patternCache.clear();
  patternCache.set(source, re);
  return re;
};

const patternFindings = (l: ListingInput, rule: RuleConfig): Finding[] => {
  const out: Finding[] = [];
  for (const field of fieldsOf(rule)) {
    const raw = fieldText(l, field);
    if (!raw) continue;
    const plain = plainText(raw);
    const folded = foldText(raw);
    for (const source of rule.patterns) {
      const re = compilePattern(source);
      if (!re) continue;
      const m = re.exec(plain) ?? (folded !== plain ? re.exec(folded) : null);
      if (!m) continue;
      const text = re.exec(plain) ? plain : folded;
      if (nearAny(text, m.index, rule.exceptions)) continue;
      out.push({ field, confidence: FIELD_CONFIDENCE[field], reason: `Matches a pattern of this rule in the ${field}.`, evidence: excerpt(text, m.index) });
      break;
    }
  }
  return out;
};

// ---------- Built-in analyzers ----------

const SHORTENERS = ['bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'cutt.ly', 'rb.gy', 'shorturl.at', 'tiny.cc', 'rebrand.ly', 's.id', 'v.gd', 't.ly'];
const COLORS = new Set('black white red blue green yellow pink purple grey gray silver gold golden rose orange brown navy beige maroon cream'.split(' '));
const DISCUSSION_WORDS = ['book', 'novel', 'guide', 'history', 'documentary', 'poster', 'magazine', 'comic', 'dvd', 'textbook', 'course', 'encyclopedia', 'biography', 'বই', 'উপন্যাস', 'ইতিহাস'];

const linksIn = (l: ListingInput, rule: RuleConfig) =>
  fieldsOf(rule).flatMap((field) => findLinks(fieldText(l, field)).map((link) => ({ ...link, field })));

const analyzers: Record<ModerationAnalyzer, (l: ListingInput, rule: RuleConfig, ctx: EngineContext) => Finding[]> = {
  keyword_stuffing: (l) => {
    const out: Finding[] = [];
    const words = tokens(l.title).filter((t) => t.length > 1 && !/^\d+$/.test(t));
    const counts = new Map<string, number>();
    for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1);
    const [top, times] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? ['', 0];
    const unique = counts.size / Math.max(1, words.length);
    if (times >= 3) out.push({ field: 'title', confidence: 0.9, reason: `The word “${top}” is used ${times} times in the title.`, evidence: short(l.title) });
    else if (words.length >= 6 && unique < 0.6) out.push({ field: 'title', confidence: 0.8, reason: 'Most words of the title are repeats.', evidence: short(l.title) });
    else if (times === 2 && words.length <= 8) out.push({ field: 'title', confidence: 0.4, reason: `The word “${top}” appears twice in a short title.`, evidence: short(l.title) });

    const desc = contentTokens(fieldText(l, 'description')).filter((t) => !/^\d+$/.test(t));
    if (desc.length >= 40) {
      const dc = new Map<string, number>();
      for (const w of desc) dc.set(w, (dc.get(w) ?? 0) + 1);
      const [word, n] = [...dc.entries()].sort((a, b) => b[1] - a[1])[0];
      if (n >= 8 && n / desc.length >= 0.08) {
        out.push({ field: 'description', confidence: 0.7, reason: `“${word}” makes up ${Math.round((n / desc.length) * 100)}% of the description’s words.`, evidence: `${word} ×${n}` });
      }
    }
    return out;
  },

  formatting: (l) => {
    const t = l.title.normalize('NFKC');
    const letters = t.match(/\p{L}/gu) ?? [];
    const upper = t.match(/\p{Lu}/gu) ?? [];
    const symbols = t.match(/[^\p{L}\p{N}\p{M}\s.,\-/()&+'"]/gu) ?? [];
    const emoji = t.match(/\p{Extended_Pictographic}/gu) ?? [];
    const reasons: [number, string][] = [];
    if (letters.length >= 12 && upper.length / letters.length >= 0.8) reasons.push([0.6, 'The title is written in capital letters.']);
    if (t.length >= 10 && symbols.length / t.length >= 0.2) reasons.push([0.6, 'The title is full of symbols.']);
    if (/([!?*$#@~★☆✔✅🔥])\1{2,}/u.test(t)) reasons.push([0.7, 'The title repeats punctuation or symbols.']);
    if (emoji.length >= 3) reasons.push([0.6, `The title has ${emoji.length} emoji.`]);
    if (!reasons.length) return [];
    const [confidence] = reasons.sort((a, b) => b[0] - a[0])[0];
    return [{ field: 'title', confidence, reason: reasons.map((r) => r[1]).join(' '), evidence: short(l.title) }];
  },

  promotional_phrases: (l, rule) => {
    const inTitle = findTerms(l.title, rule.keywords);
    const elsewhere = (['description', 'tags', 'highlights'] as const).flatMap((f) => findTerms(fieldText(l, f), rule.keywords));
    let confidence = 0;
    if (inTitle.length >= 2) confidence = 0.9;
    else if (inTitle.length === 1 && elsewhere.length >= 1) confidence = 0.7;
    else if (elsewhere.length >= 3) confidence = 0.7;
    else if (inTitle.length === 1) confidence = 0.5;
    else if (elsewhere.length) confidence = 0.3;
    if (!confidence) return [];
    const found = [...new Set([...inTitle, ...elsewhere].map((m) => m.term))];
    return [{ field: inTitle.length ? 'title' : 'description', confidence, reason: `${found.length} sales phrase${found.length === 1 ? '' : 's'} (${found.slice(0, 4).join(', ')}).`, evidence: short(inTitle.length ? l.title : found.join(', ')) }];
  },

  repetitive_content: (l) => {
    const out: Finding[] = [];
    const seen = new Map<string, number>();
    for (const s of sentences(fieldText(l, 'description'))) seen.set(s, (seen.get(s) ?? 0) + 1);
    const repeated = [...seen.entries()].filter(([, n]) => n > 1);
    if (repeated.length) {
      out.push({ field: 'description', confidence: repeated.length >= 2 || repeated[0][1] >= 3 ? 0.8 : 0.6, reason: `${repeated.length} sentence${repeated.length === 1 ? ' is' : 's are'} repeated in the description.`, evidence: short(repeated[0][0]) });
    }
    const highlights = l.highlights.map((h) => plainText(h)).filter(Boolean);
    if (new Set(highlights).size < highlights.length) out.push({ field: 'highlights', confidence: 0.6, reason: 'The same highlight is listed more than once.', evidence: '' });
    const tags = l.tags.map((t) => plainText(t)).filter(Boolean);
    if (tags.length > 25) out.push({ field: 'tags', confidence: 0.6, reason: `${tags.length} tags: an unusually long keyword list.`, evidence: short(tags.slice(0, 8).join(', ')) });
    else if (tags.length - new Set(tags).size >= 2) out.push({ field: 'tags', confidence: 0.6, reason: 'Tags are repeated.', evidence: short(tags.join(', ')) });
    return out;
  },

  link_shortener: (l, rule) => {
    const list = rule.keywords.length ? rule.keywords : SHORTENERS;
    const found = linksIn(l, rule).filter((x) => list.some((d) => hostMatches(x.host, d)));
    return found.length ? [{ field: found[0].field, confidence: 1, reason: `Shortened link${found.length === 1 ? '' : 's'}: ${[...new Set(found.map((f) => f.host))].join(', ')}.`, evidence: short(found[0].url) }] : [];
  },

  external_links: (l, rule) => {
    const found = linksIn(l, rule).filter((x) => !rule.exceptions.some((d) => hostMatches(x.host, d)) && !SHORTENERS.some((d) => hostMatches(x.host, d)));
    if (!found.length) return [];
    const hosts = [...new Set(found.map((f) => f.host))];
    return [{ field: found[0].field, confidence: 0.8, reason: `Link${hosts.length === 1 ? '' : 's'} to ${hosts.slice(0, 5).join(', ')} (not on the trusted list).`, evidence: short(found[0].url) }];
  },

  phishing_links: (l, rule) => {
    const out: Finding[] = [];
    const brands = rule.keywords.map((b) => plainText(b));
    for (const link of linksIn(l, rule)) {
      const host = link.host;
      const label = host.split('.').slice(0, -1).join('.') || host;
      const unleet = label.replace(/0/g, 'o').replace(/1/g, 'l').replace(/3/g, 'e').replace(/5/g, 's').replace(/@/g, 'a');
      let reason = '';
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) reason = 'Links to a raw IP address.';
      else if (host.includes('xn--')) reason = 'Links to a look-alike (punycode) domain.';
      else {
        const brand = brands.find((b) => (unleet.includes(b) && !label.includes(b)) || (label.includes(b) && /(login|secure|verify|account|support|wallet|claim|gift)/.test(label) && !hostMatches(host, `${b}.com`)));
        if (brand) reason = `The domain imitates “${brand}”.`;
      }
      if (reason) out.push({ field: link.field, confidence: 0.9, reason, evidence: short(link.url) });
    }
    for (const field of fieldsOf(rule)) {
      const m = findTerms(fieldText(l, field), ['verify your account', 'confirm your password', 'login to claim', 'claim your prize', 'enter your otp', 'share your otp']);
      if (m.length) out.push({ field, confidence: 0.8, reason: 'Asks buyers for account details or codes.', evidence: excerpt(m[0].text, m[0].index) });
    }
    return out.slice(0, 1);
  },

  payment_links: (l, rule) => {
    const out: Finding[] = [];
    for (const field of fieldsOf(rule)) {
      const raw = fieldText(l, field);
      if (!raw) continue;
      const plain = plainText(raw);
      if (/paypal\.me\//.test(plain)) out.push({ field, confidence: 1, reason: 'A PayPal.me payment link.', evidence: short(plain.match(/paypal\.me\/\S+/)?.[0] ?? '') });
      const wallet = /(bkash|bikash|nagad|rocket|upay|বিকাশ|নগদ|রকেট)/u.exec(plain);
      if (wallet) {
        const near = plain.slice(Math.max(0, wallet.index - 40), wallet.index + 60);
        if (new RegExp(PHONE_RE.source).test(near)) out.push({ field, confidence: 1, reason: 'A mobile-wallet number to pay outside ShopSphere.', evidence: excerpt(plain, wallet.index) });
      }
      if (/\b(bc1[a-z0-9]{25,59}|[13][a-km-zA-HJ-NP-Z1-9]{25,34}|0x[a-f0-9]{40}|T[1-9A-HJ-NP-Za-km-z]{33})\b/.test(raw)) out.push({ field, confidence: 0.9, reason: 'A cryptocurrency wallet address.', evidence: '' });
      const phrases = findTerms(raw, rule.keywords);
      if (phrases.length) out.push({ field, confidence: 0.8, reason: `Payment outside the platform (${phrases[0].term}).`, evidence: excerpt(phrases[0].text, phrases[0].index) });
    }
    return out.sort((a, b) => b.confidence - a.confidence).slice(0, 1);
  },

  contact_info: (l, rule) => {
    const out: Finding[] = [];
    for (const field of fieldsOf(rule)) {
      const raw = fieldText(l, field);
      if (!raw) continue;
      const plain = plainText(raw);
      const phone = new RegExp(PHONE_RE.source, 'g').exec(plain);
      const email = new RegExp(EMAIL_RE.source, 'gi').exec(plain);
      if (phone) out.push({ field, confidence: 0.9, reason: 'A phone number.', evidence: excerpt(plain, phone.index, 60) });
      else if (email) out.push({ field, confidence: 0.9, reason: 'An email address.', evidence: excerpt(plain, email.index, 60) });
      else {
        // A messenger's name is only contact information next to a number or a handle ("imo" is also "in my opinion").
        for (const m of findTerms(raw, rule.keywords)) {
          const near = m.text.slice(Math.max(0, m.index - 40), m.index + 60);
          if (/\d{7,}|@[a-z0-9_.]{3,}/.test(near.replace(/[\s-]/g, ''))) {
            out.push({ field, confidence: 0.9, reason: `A ${m.term} contact.`, evidence: excerpt(m.text, m.index, 60) });
            break;
          }
          if (/(call|contact|যোগাযোগ|ফোন)/u.test(m.term)) {
            out.push({ field, confidence: 0.4, reason: `Asks buyers to contact the seller directly (“${m.term}”).`, evidence: excerpt(m.text, m.index, 60) });
            break;
          }
        }
      }
    }
    return out.sort((a, b) => b.confidence - a.confidence).slice(0, 1);
  },

  duplicate_listing: (l, rule, ctx) => {
    let best: { score: number; other: SimilarListing } | null = null;
    const titleWords = new Set(tokens(l.title));
    for (const other of ctx.sellerListings) {
      if (plainText(other.category) !== plainText(l.category)) continue;
      const brandA = plainText(l.brand);
      const brandB = plainText(other.brand);
      if (brandA && brandB && brandA !== brandB) continue;
      // Variants (another size, capacity or colour) are separate products.
      const otherWords = new Set(tokens(other.title));
      const differing = [...titleWords].filter((w) => !otherWords.has(w)).concat([...otherWords].filter((w) => !titleWords.has(w)));
      if (differing.some((w) => /\d/.test(w) || COLORS.has(w))) continue;
      const titleSim = textSimilarity(l.title, other.title);
      if (titleSim < rule.threshold) continue;
      const a = fieldText(l, 'description');
      const b = other.description;
      const descSim = a.length >= 30 && b.length >= 30 ? textSimilarity(a, b) : titleSim;
      const score = 0.6 * titleSim + 0.4 * descSim;
      if (score >= rule.threshold && (!best || score > best.score)) best = { score, other };
    }
    return best
      ? [{ field: 'title', confidence: Math.min(1, best.score), reason: `${Math.round(best.score * 100)}% alike to the seller’s listing “${short(best.other.title, 60)}”.`, evidence: `Product ${best.other.id}` }]
      : [];
  },

  copied_description: (l, _rule, ctx) =>
    ctx.copiedCount > 0 && fieldText(l, 'description').length >= 200
      ? [{ field: 'description', confidence: 0.6, reason: `The description is identical to ${ctx.copiedCount} other seller${ctx.copiedCount === 1 ? '’s listing' : 's’ listings'}.`, evidence: '' }]
      : [],

  price_anomaly: (l, rule, ctx) => {
    // The odd-price detection measures the price more precisely (similar products, not the whole category).
    if (ctx.priceAnalysis) return [];
    if (!ctx.categoryMedian || !(l.price > 0)) return [];
    const ratio = l.price / ctx.categoryMedian;
    return ratio < rule.threshold
      ? [{ field: 'price', confidence: 0.8, reason: `Priced at ${Math.round(ratio * 100)}% of the category’s median price.`, evidence: `${l.price} vs median ${Math.round(ctx.categoryMedian)}` }]
      : [];
  },

  inflated_discount: (l, rule) => {
    if (!l.oldPrice || !(l.oldPrice > l.price) || !(l.price > 0)) return [];
    const off = 1 - l.price / l.oldPrice;
    return off >= rule.threshold ? [{ field: 'price', confidence: 0.8, reason: `A ${Math.round(off * 100)}% discount from the regular price.`, evidence: `${l.oldPrice} → ${l.price}` }] : [];
  },

  ai_text: (_l, rule, ctx) => providerFindings(ctx.aiText, rule, 'description'),
  ai_image: (_l, rule, ctx) => providerFindings(ctx.aiImages, rule, 'images'),
  copied_photo: (_l, _rule, ctx) => photoFindings(ctx.photoMatches, false),
  own_photo_duplicate: (_l, _rule, ctx) => photoFindings(ctx.photoMatches, true),
  price_risk_high: (_l, _rule, ctx) => priceFindings(ctx.priceAnalysis, 'high'),
  price_risk_medium: (_l, _rule, ctx) => priceFindings(ctx.priceAnalysis, 'medium'),
  ai_review: (_l, _rule, ctx) => reviewFindings(ctx.aiReview),
  ai_category_mismatch: (l, _rule, ctx) => categoryFindings(l, ctx.aiReview),
};

/** Analyzers whose threshold is a parameter of their own (similarity, price share), not a minimum confidence. */
const THRESHOLD_IS_PARAMETER = new Set<ModerationAnalyzer>(['duplicate_listing', 'price_anomaly', 'inflated_discount']);

// ---------- AI provider categories ----------

const PROVIDER_CATEGORIES: Record<string, { category: ModerationCategory; severity: ModerationSeverity; label: string }> = {
  'sexual/minors': { category: 'abuse', severity: 'critical', label: 'sexual content involving minors' },
  sexual: { category: 'abuse', severity: 'high', label: 'sexual content' },
  hate: { category: 'abuse', severity: 'high', label: 'hate speech' },
  'hate/threatening': { category: 'abuse', severity: 'high', label: 'threatening hate speech' },
  harassment: { category: 'abuse', severity: 'medium', label: 'harassment' },
  'harassment/threatening': { category: 'abuse', severity: 'high', label: 'threats' },
  violence: { category: 'abuse', severity: 'high', label: 'violence' },
  'violence/graphic': { category: 'abuse', severity: 'high', label: 'graphic violence' },
  'self-harm': { category: 'abuse', severity: 'high', label: 'self-harm' },
  'self-harm/intent': { category: 'abuse', severity: 'high', label: 'self-harm' },
  'self-harm/instructions': { category: 'abuse', severity: 'high', label: 'self-harm instructions' },
  illicit: { category: 'banned', severity: 'high', label: 'illicit goods or activity' },
  'illicit/violent': { category: 'banned', severity: 'high', label: 'weapons or violent wrongdoing' },
};

const providerFindings = (scores: ProviderScore[] | null | undefined, rule: RuleConfig, field: ModerationField): Finding[] => {
  if (!scores) return [];
  return scores
    .filter((s) => s.score >= rule.threshold && PROVIDER_CATEGORIES[s.name])
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((s) => {
      const known = PROVIDER_CATEGORIES[s.name];
      return {
        field,
        confidence: Math.round(s.score * 1000) / 1000,
        reason: `The moderation provider scored ${field === 'images' ? 'a photo' : 'the text'} ${Math.round(s.score * 100)}% for ${known.label}.`,
        evidence: s.name,
        category: known.category,
        severity: known.severity,
      };
    });
};

// ---------- AI product review ----------

const REVIEW_CATEGORIES: Record<AiFindingType, ModerationCategory> = {
  prohibited_item: 'banned',
  counterfeit: 'fraud',
  misleading_claim: 'misleading',
  unsafe_product: 'restricted',
  adult_content: 'abuse',
  hate_or_abuse: 'abuse',
  spam: 'spam',
  off_platform_contact: 'fraud',
  category_mismatch: 'misleading',
  image_mismatch: 'misleading',
  other: 'misleading',
};
const REVIEW_FIELDS: Record<AiReviewFinding['field'], ModerationField | null> = { title: 'title', description: 'description', brand: 'brand', category: 'category', images: 'images', other: null };
const REVIEW_LABELS: Record<AiFindingType, string> = {
  prohibited_item: 'a prohibited or restricted item',
  counterfeit: 'a possible counterfeit',
  misleading_claim: 'a misleading claim',
  unsafe_product: 'an unsafe product',
  adult_content: 'adult content',
  hate_or_abuse: 'abusive content',
  spam: 'spam',
  off_platform_contact: 'contact or payment outside ShopSphere',
  category_mismatch: 'a category that doesn’t fit',
  image_mismatch: 'photos that don’t match the product',
  other: 'a policy concern',
};

/** The review's findings (the category is its own rule). The model only advises: these become flag / review hits. */
const reviewFindings = (review: AiReview | null | undefined): Finding[] => {
  if (!review) return [];
  const out: Finding[] = review.findings
    .filter((f) => f.type !== 'category_mismatch')
    .map((f) => ({
      field: REVIEW_FIELDS[f.field],
      confidence: f.confidence,
      reason: `The AI review found ${REVIEW_LABELS[f.type]}: ${f.reason}`,
      evidence: `${f.type} · ${f.severity} · ${Math.round(f.confidence * 100)}%`,
      category: REVIEW_CATEGORIES[f.type],
      severity: f.severity,
      // A minor concern is a warning for an admin to look at, not a reason to wait for review.
      ...(f.severity === 'low' && { soften: 'a minor concern of the AI review' }),
    }));
  if (review.brandClaim.authenticityConcern && !out.some((f) => f.category === 'fraud')) {
    out.push({ field: 'brand', confidence: 0.7, reason: `The AI review doubts the ${review.brandClaim.brand ? `“${review.brandClaim.brand}” ` : ''}brand claim: ${review.brandClaim.reason}`, evidence: 'brand authenticity', category: 'fraud', severity: 'high' });
  }
  if (review.promptInjectionDetected && !out.some((f) => f.category === 'spam' && f.severity === 'high')) {
    out.push({ field: 'description', confidence: 0.9, reason: 'The listing text tries to give instructions to the automatic review.', evidence: 'prompt injection', category: 'spam', severity: 'high' });
  }
  return out;
};

const categoryFindings = (l: ListingInput, review: AiReview | null | undefined): Finding[] => {
  if (!review || review.categoryConsistency.consistent) return [];
  const c = review.categoryConsistency;
  return [
    {
      field: 'category',
      confidence: c.confidence,
      reason: `The AI review thinks the product doesn’t belong in “${l.subcategory || l.category}”${c.suggestedCategory ? `; a better fit may be “${c.suggestedCategory}”` : ''}.`,
      evidence: c.suggestedCategory || 'category mismatch',
    },
  ];
};

// ---------- Copied photos ----------

/**
 * Confidence from how the match was found: the same file 1; very similar at least 0.9; a possible match at most 0.85,
 * so it stays below the rules' default threshold (0.9) and is softened one step (review → flag, flag → warn only).
 */
const photoConfidence = (m: PhotoMatchFinding) =>
  m.level === 'exact' ? 1 : m.level === 'high' ? Math.min(0.99, Math.max(0.9, m.score / 100)) : Math.min(0.85, m.score / 100);

const PRICE_TYPE_TEXT: Record<string, string> = {
  UNUSUALLY_LOW_PRICE: 'The price is unusually low for similar products',
  UNUSUALLY_HIGH_PRICE: 'The price is unusually high for similar products',
  EXTREME_PRICE_CHANGE: 'The price changed by an unusual amount',
  INVALID_PRICE: 'The price is not valid',
};
const takaText = (n: number) => `৳${Math.round(n).toLocaleString('en-US')}`;

/**
 * Odd-price detection (docs/PRICE_ANOMALY.md): high / critical risk for PRICE-RISK-HIGH, medium risk for
 * PRICE-RISK-MEDIUM. Worded as a question about the price, never as an accusation.
 */
const priceFindings = (a: EngineContext['priceAnalysis'], band: 'high' | 'medium'): Finding[] => {
  if (!a) return [];
  const inBand = band === 'high' ? a.riskScore >= a.highScore : a.riskScore >= a.mediumScore && a.riskScore < a.highScore;
  if (!inBand) return [];
  const range = a.typicalRange ? `comparable products typically cost ${takaText(a.typicalRange.low)}–${takaText(a.typicalRange.high)}` : '';
  const deviation = a.deviationPercentage !== null ? `${a.deviationPercentage > 0 ? '+' : ''}${Math.round(a.deviationPercentage)}% vs the median ${takaText(a.referenceMedianPrice ?? 0)}` : '';
  const change = a.priceChangePercentage !== null && a.anomalyType === 'EXTREME_PRICE_CHANGE' ? `${a.priceChangePercentage > 0 ? '+' : ''}${Math.round(a.priceChangePercentage)}% from ${takaText(a.previousPrice ?? 0)}` : '';
  const facts = [range, deviation, change].filter(Boolean).join('; ');
  return [
    {
      field: 'price',
      confidence: a.anomalyType === 'INVALID_PRICE' ? 1 : Math.max(0.5, a.confidence),
      reason: `${PRICE_TYPE_TEXT[a.anomalyType] ?? 'The price is unusual'}: listed at ${takaText(a.listedPrice)}${facts ? ` (${facts})` : ''}. Risk score ${a.riskScore}/100.`,
      evidence: a.reasons.join(' '),
      severity: band === 'high' ? (a.riskLevel === 'CRITICAL' ? 'critical' : 'high') : 'medium',
      ...(band === 'medium' && a.explained && a.allowMediumWithExplanation && { soften: 'the seller explained the price' }),
    },
  ];
};

const photoFindings = (matches: PhotoMatchFinding[] | undefined, own: boolean): Finding[] =>
  (matches ?? [])
    .filter((m) => (m.relation === 'own') === own)
    .map((m) => {
      const whose = m.relation === 'own' ? 'another of this seller’s listings' : m.relation === 'store' ? 'a ShopSphere product' : 'another seller’s listing';
      const how =
        m.level === 'exact'
          ? 'is the same file as'
          : m.method === 'crop'
            ? 'looks like a cropped version of (or the uncropped original of)'
            : m.level === 'high'
              ? 'looks very similar to'
              : 'may be similar to';
      return {
        field: 'images' as const,
        confidence: photoConfidence(m),
        reason: `Photo ${m.photo} ${how} a photo of ${whose}.`,
        evidence: `photo ${m.photo} ↔ product ${m.matchedProductId} · ${m.method}${m.distance === null ? '' : ` distance ${m.distance}`} · score ${m.score}`,
      };
    });

// ---------- Rules → hits ----------

const ORDER: ModerationAction[] = ['allow', 'flag', 'review', 'reject'];
const softer = (a: ModerationAction): ModerationAction => ORDER[Math.max(0, ORDER.indexOf(a) - 1)];
const atLeast = (a: ModerationAction, floor: ModerationAction) => (ORDER.indexOf(a) < ORDER.indexOf(floor) ? floor : a);
/** Categories that are never published automatically once they match, however weak the match. */
const HELD_CATEGORIES = new Set<ModerationCategory>(['banned', 'restricted', 'fraud']);

const appliesToCategory = (rule: RuleConfig, ctx: EngineContext) => !rule.productTypes.length || rule.productTypes.some((t) => ctx.categoryPath.includes(t));

/** Runs one rule. At most one hit per rule: its strongest finding. */
export const runRule = (l: ListingInput, rule: RuleConfig, ctx: EngineContext): ModerationHit | null => {
  if (!rule.enabled || rule.archived || !appliesToCategory(rule, ctx)) return null;
  let findings: Finding[] = [];
  if (rule.detectionType === 'keywords') findings = keywordFindings(l, rule);
  else if (rule.detectionType === 'pattern') findings = patternFindings(l, rule);
  else if (rule.analyzer) findings = analyzers[rule.analyzer]?.(l, rule, ctx) ?? [];
  if (!findings.length) return null;

  const best = findings.sort((a, b) => b.confidence - a.confidence)[0];
  const category = best.category ?? rule.category;
  let applied = rule.action;
  const notes: string[] = [];

  if (applied !== 'allow' && !(rule.analyzer && THRESHOLD_IS_PARAMETER.has(rule.analyzer)) && best.confidence < rule.threshold) {
    applied = softer(applied);
    notes.push(`confidence ${Math.round(best.confidence * 100)}% is below the rule’s ${Math.round(rule.threshold * 100)}%`);
  }
  if (applied !== 'allow' && best.soften) {
    applied = softer(applied);
    notes.push(best.soften);
  }

  if ((category === 'banned' || category === 'restricted') && applied === 'reject') {
    const inIdentity = findings.some((f) => f.field && IDENTITY_FIELDS.has(f.field));
    const contextCategory = rule.contextCategories.find((c) => ctx.categoryPath.includes(c));
    const discussion = findTerms(l.title, DISCUSSION_WORDS)[0]?.term;
    if (contextCategory) notes.push(`listed under “${contextCategory}”, so it may be about the subject`);
    else if (discussion) notes.push(`the title says “${discussion}”, so it may be about the subject`);
    else if (!inIdentity) notes.push('only mentioned in the description, not in what is being sold');
    if (contextCategory || discussion || !inIdentity) applied = 'review';
  }

  // A potentially prohibited item is never published on a weak match: it waits for a person.
  if (HELD_CATEGORIES.has(category) && rule.action !== 'allow') applied = atLeast(applied, 'flag');

  return {
    ruleId: rule.ruleId,
    name: rule.name,
    category,
    severity: best.severity ?? rule.severity,
    confidence: Math.round(best.confidence * 1000) / 1000,
    reason: best.reason,
    action: rule.action,
    appliedAction: applied,
    field: best.field,
    evidence: short(best.evidence, 160),
    source: rule.analyzer === 'ai_text' ? 'ai_text' : rule.analyzer === 'ai_image' ? 'ai_image' : rule.analyzer && PHOTO_ANALYZERS.has(rule.analyzer) ? 'image_hash' : rule.analyzer && REVIEW_ANALYZERS.has(rule.analyzer) ? 'ai_review' : 'rules',
    contextNote: notes.length ? notes.join('; ') : null,
  };
};

export const runRules = (l: ListingInput, rules: readonly RuleConfig[], ctx: EngineContext, only?: (rule: RuleConfig) => boolean) =>
  rules.filter((r) => !only || only(r)).flatMap((r) => runRule(l, r, ctx) ?? []);

// ---------- Decision ----------

export const SEVERITY_WEIGHT: Record<ModerationSeverity, number> = { low: 5, medium: 15, high: 35, critical: 60 };
const SEVERITY_ORDER: ModerationSeverity[] = ['low', 'medium', 'high', 'critical'];

export const riskScore = (hits: readonly ModerationHit[]) => Math.min(100, Math.round(hits.reduce((sum, h) => sum + SEVERITY_WEIGHT[h.severity] * h.confidence, 0)));

export const topSeverity = (hits: readonly ModerationHit[]): ModerationSeverity | null =>
  hits.reduce<ModerationSeverity | null>((top, h) => (!top || SEVERITY_ORDER.indexOf(h.severity) > SEVERITY_ORDER.indexOf(top) ? h.severity : top), null);

export const decide = (hits: readonly ModerationHit[], config: EngineConfig): ModerationDecision => {
  const score = riskScore(hits);
  const has = (a: ModerationAction) => hits.some((h) => h.appliedAction === a);
  let status: Exclude<ModerationStatus, 'checking' | 'changes_requested'>;
  if (has('reject')) status = 'rejected';
  else if (has('review')) status = 'pending_review';
  else if (has('flag') || score > config.autoApproveThreshold) status = config.manualReviewEnabled ? 'flagged' : 'approved';
  else status = 'approved';
  return {
    status,
    score,
    categories: [...new Set(hits.filter((h) => h.appliedAction !== 'allow').map((h) => h.category))],
    hits: [...hits],
    requiresManualReview: status === 'pending_review' || status === 'flagged',
  };
};

/** Engine entry point: the listing through every rule, and the decision. */
export const evaluateListing = (l: ListingInput, rules: readonly RuleConfig[], ctx: EngineContext, config: EngineConfig) => decide(runRules(l, rules, ctx), config);

// ---------- What sellers are told ----------

const GENERIC: Record<ModerationCategory, string> = {
  spam: 'Parts of the listing look like spam. Keep the title and description clear and about the product.',
  abuse: 'The listing contains content that isn’t allowed on ShopSphere.',
  banned: 'The product appears to fall under a prohibited category.',
  restricted: 'This kind of product needs an administrator’s approval before it can be sold.',
  misleading: 'The listing contains claims that may mislead customers.',
  fraud: 'Parts of the listing look unsafe for customers.',
  duplicate: 'The listing looks like a duplicate.',
  manipulation: 'Some product information looks inaccurate (for example the prices).',
};

/** One reason per rule that matched, in words for the seller: never keywords, patterns, scores or evidence. */
export const sellerReasons = (hits: readonly ModerationHit[], rules: readonly RuleConfig[]): SellerModerationReason[] => {
  const byId = new Map(rules.map((r) => [r.ruleId, r]));
  const seen = new Set<string>();
  const out: SellerModerationReason[] = [];
  for (const h of [...hits].sort((a, b) => ORDER.indexOf(b.appliedAction) - ORDER.indexOf(a.appliedAction))) {
    const rule = byId.get(h.ruleId);
    const message = rule?.sellerMessage || GENERIC[h.category];
    if (seen.has(message)) continue;
    seen.add(message);
    out.push({ category: h.category, message, policyReference: rule?.policyReference ?? '', requirements: rule?.requirements ?? null });
  }
  return out.slice(0, 8);
};

export const STATUS_MESSAGES: Record<ModerationStatus, string> = {
  checking: 'Your product is being checked. This usually takes a few seconds.',
  approved: 'Your product listing has been approved.',
  pending_review: 'Your product is waiting for administrator review.',
  flagged: 'Your product needs attention. Please review the moderation feedback.',
  rejected: 'Your product listing was rejected.',
  changes_requested: 'An administrator asked for changes to your product. Edit it to submit it again.',
  suspended: 'An administrator suspended this listing. It is hidden from the shop; contact support if you think this is a mistake.',
};

/** Keyword checks are case- and form-insensitive; exported for the rule tester. */
export const keywordMatches = (text: string, keyword: string) => {
  const re = keywordRegex(keyword);
  re.lastIndex = 0;
  const found = re.test(plainText(text)) || re.test(foldText(text));
  re.lastIndex = 0;
  return found;
};
