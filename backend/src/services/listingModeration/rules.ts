// Moderation rules from the database (docs/LISTING_MODERATION.md): the built-in ones are created on first use, then
// everything is read from ModerationRule, cached for a short while. A rule change clears the cache at once.

import mongoose from 'mongoose';
import ModerationRule from '../../models/ModerationRule.ts';
import { DEFAULT_RULES } from './defaultRules.ts';
import type { RuleConfig } from './engine.ts';

const CACHE_MS = 30_000;
let cache: { at: number; rules: RuleConfig[] } | null = null;
let seeded: Promise<void> | null = null;

/**
 * Creates the built-in rules that aren't in the database yet. An existing rule is only updated when its definition's
 * version went up and no admin has edited it since (updatedBy is empty): an admin's changes are never overwritten.
 */
export const ensureSystemRules = async () => {
  const existing = (await ModerationRule.find({ system: true }).select('ruleId systemVersion updatedBy').lean()) as unknown as {
    ruleId: string;
    systemVersion: number;
    updatedBy: unknown;
  }[];
  const byId = new Map(existing.map((r) => [r.ruleId, r]));
  const ops: mongoose.AnyBulkWriteOperation[] = [];
  for (const def of DEFAULT_RULES) {
    const { version, ...fields } = def;
    const doc = {
      ...fields,
      analyzer: def.analyzer ?? null,
      keywords: def.keywords ?? [],
      patterns: def.patterns ?? [],
      exceptions: def.exceptions ?? [],
      productTypes: def.productTypes ?? [],
      contextCategories: def.contextCategories ?? [],
      fields: def.fields ?? [],
      protected: def.protected ?? false,
      requirements: def.requirements ?? null,
      system: true,
      systemVersion: version,
    };
    const current = byId.get(def.ruleId);
    if (!current) {
      ops.push({ updateOne: { filter: { ruleId: def.ruleId }, update: { $setOnInsert: { ...doc, enabled: def.enabled ?? true } }, upsert: true } });
    } else if (current.systemVersion < version && !current.updatedBy) {
      ops.push({ updateOne: { filter: { ruleId: def.ruleId, updatedBy: null }, update: { $set: doc } } });
    }
  }
  if (ops.length) await ModerationRule.bulkWrite(ops, { ordered: false });
};

const seedOnce = () => {
  seeded ??= ensureSystemRules().catch((err) => {
    seeded = null;
    throw err;
  });
  return seeded;
};

export const clearRuleCache = () => {
  cache = null;
};

/** Every enabled, not archived rule, as the engine reads them. */
export const loadRules = async (): Promise<RuleConfig[]> => {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.rules;
  await seedOnce();
  const docs = (await ModerationRule.find({ enabled: true, archived: false }).lean()) as unknown as RuleConfig[];
  const rules = docs.map((d) => ({ ...d, keywords: d.keywords ?? [], patterns: d.patterns ?? [], exceptions: d.exceptions ?? [], productTypes: d.productTypes ?? [], contextCategories: d.contextCategories ?? [], fields: d.fields ?? [] }));
  cache = { at: Date.now(), rules };
  return rules;
};

/** Tests: start over. */
export const resetRuleState = () => {
  cache = null;
  seeded = null;
};

// ---------- Pattern safety ----------

/**
 * A pattern an admin may save: compiles, at most 300 characters, and none of the constructions that can take
 * exponential time on a long text (a quantified group that itself contains a quantifier, back-references).
 * Returns the problem, or null.
 */
export const patternProblem = (source: string): string | null => {
  if (!source.trim()) return 'A pattern can’t be empty';
  if (source.length > 300) return 'A pattern can be at most 300 characters';
  try {
    new RegExp(source, 'iu');
  } catch {
    return `“${source.slice(0, 60)}” isn’t a valid regular expression`;
  }
  if (/\\[1-9]|\\k</.test(source)) return 'Back-references aren’t allowed in patterns';
  // (a+)+  (a*)*  (\w+\s?)+  (x|y+){2,}
  if (/\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)\s*(?:[+*]|\{\d+,\d*\})/.test(source)) {
    return 'Nested repetition (like (a+)+) can be very slow; rewrite the pattern without it';
  }
  return null;
};
