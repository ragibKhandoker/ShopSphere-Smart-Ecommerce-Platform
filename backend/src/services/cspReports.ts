import type { CspDisposition, CspReportStats, CspViolation as CspViolationView, SecurityHeadersConfig } from '@shopsphere/shared';
import crypto from 'node:crypto';
import type mongoose from 'mongoose';
import { isTrustedOrigin } from '../config/cors.ts';
import { cspReportUri, hstsConfig, hstsHeader, PERMISSIONS_POLICY } from '../config/security.ts';
import CspViolation from '../models/CspViolation.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { DAY_MS } from '../utils/days.ts';
import { intFromEnv } from '../utils/otp.ts';
import type { CspReport, CspReportFilters } from '../validators/securityValidator.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { escapeRegex } from './productListing.ts';

// Content-Security-Policy violation reports (docs/SECURITY_HEADERS.md).
//
// Anyone can post to the report endpoint, so it is built not to be worth abusing:
//   - only reports about pages of this shop count (the page's origin must be CLIENT_URL or the API itself);
//   - addresses are cut to origin and path: query strings and fragments can hold tokens or emails;
//   - one document per kind of violation, with a count, so repeats take no room;
//   - at most CSP_REPORT_MAX_DISTINCT kinds (default 500); new kinds beyond that are dropped;
//   - each kind is removed CSP_REPORT_RETENTION_DAYS (default 30) after it was last seen;
//   - the route itself takes 16 KB at most and is rate limited per IP address.

export const cspReportSettings = () => ({
  maxDistinct: intFromEnv('CSP_REPORT_MAX_DISTINCT', 500, 10, 10_000),
  retentionDays: intFromEnv('CSP_REPORT_RETENTION_DAYS', 30, 1, 365),
});

/** What a browser puts in blocked-uri instead of an address. */
const KEYWORDS = new Set(['inline', 'eval', 'wasm-eval', 'self', 'trusted-types-policy', 'trusted-types-sink', 'blob', 'data']);
/** Reports caused by the visitor's own browser extensions: noise. */
const EXTENSION = /^(chrome|moz|safari|safari-web|ms-browser)-extension:/i;
const DIRECTIVE = /^[a-z-]{3,40}$/;

/** "https://shop.example/p?token=x#y" -> "https://shop.example/p". Not a web address: its scheme only. */
export const safeUrl = (value: string, max = 200) => {
  const v = value.trim();
  if (!v) return '';
  const word = v.toLowerCase().replace(/:$/, '');
  if (KEYWORDS.has(word)) return word === 'data' || word === 'blob' ? `${word}:` : word;
  try {
    const url = new URL(v);
    if (!/^(https?|wss?):$/.test(url.protocol)) return url.protocol;
    return `${url.origin}${url.pathname}`.slice(0, max);
  } catch {
    return '';
  }
};

const originOf = (value: string) => {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
};

/** A report worth keeping, cleaned; null for anything else. `apiOrigin`: this server's own pages. */
export const cleanReport = (r: CspReport, apiOrigin: string) => {
  if (EXTENSION.test(r.blockedUrl) || EXTENSION.test(r.sourceFile)) return null;
  const page = originOf(r.documentUrl);
  // Forged reports about other websites are not worth a byte.
  if (!page || (page !== apiOrigin && !isTrustedOrigin(page))) return null;
  const directive = r.directive.trim().toLowerCase();
  if (!DIRECTIVE.test(directive)) return null;
  const disposition: CspDisposition = r.disposition === 'report' ? 'report' : 'enforce';
  return {
    directive,
    disposition,
    documentUri: safeUrl(r.documentUrl),
    blockedUri: safeUrl(r.blockedUrl) || 'unknown',
    sourceFile: safeUrl(r.sourceFile),
    line: Number.isInteger(r.line) ? (r.line as number) : null,
    column: Number.isInteger(r.column) ? (r.column as number) : null,
  };
};

type Clean = NonNullable<ReturnType<typeof cleanReport>>;

const keyOf = (c: Clean) =>
  crypto.createHash('sha256').update([c.directive, c.disposition, c.blockedUri, c.documentUri, c.sourceFile, c.line, c.column].join('|')).digest('hex');

/** Kinds dropped because the store was full, since the server started: for the log only. */
let dropped = 0;

/**
 * Stores the reports of one request. Returns how many were kept. Never throws: a report must never fail
 * anything (and the reply is the same 204 either way).
 */
export const recordCspReports = async (reports: CspReport[], apiOrigin: string) => {
  let kept = 0;
  const { maxDistinct, retentionDays } = cspReportSettings();
  for (const report of reports) {
    const clean = cleanReport(report, apiOrigin);
    if (!clean) continue;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + retentionDays * DAY_MS);
    const key = keyOf(clean);
    try {
      const seen = await CspViolation.updateOne({ key }, { $inc: { count: 1 }, $set: { lastSeenAt: now, expiresAt } });
      if (seen.matchedCount) {
        kept++;
        continue;
      }
      if ((await CspViolation.estimatedDocumentCount()) >= maxDistinct) {
        if (dropped++ % 100 === 0) console.warn(`[csp] Report store full (${maxDistinct} kinds): new kinds are dropped`);
        continue;
      }
      await CspViolation.create({ key, ...clean, count: 1, firstSeenAt: now, lastSeenAt: now, expiresAt });
      kept++;
      // Once per kind, without anything personal.
      console.warn(`[csp] ${clean.disposition === 'report' ? 'Would block' : 'Blocked'} ${clean.directive}: ${clean.blockedUri} on ${clean.documentUri}`);
    } catch (err) {
      // Two reports of a new kind at once: the second one counts on the first.
      if ((err as { code?: number }).code === 11000) {
        await CspViolation.updateOne({ key }, { $inc: { count: 1 }, $set: { lastSeenAt: now, expiresAt } }).catch(() => {});
        kept++;
      } else {
        console.error('[csp] Report not saved:', (err as Error).message);
      }
    }
  }
  return kept;
};

// ---------- For admins ----------

interface Doc {
  _id: mongoose.Types.ObjectId;
  directive: string;
  blockedUri: string;
  documentUri: string;
  sourceFile: string;
  line: number | null;
  column: number | null;
  disposition: CspDisposition;
  count: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
}

const view = (d: Doc): BeforeJson<CspViolationView> => ({
  id: String(d._id),
  directive: d.directive,
  blockedUri: d.blockedUri,
  documentUri: d.documentUri,
  sourceFile: d.sourceFile,
  line: d.line ?? null,
  column: d.column ?? null,
  disposition: d.disposition,
  count: d.count,
  firstSeenAt: d.firstSeenAt,
  lastSeenAt: d.lastSeenAt,
});

/** The API's own header settings, as they are now. Nothing secret: the same values every response shows. */
export const securityHeadersConfig = (): SecurityHeadersConfig => {
  const hsts = hstsConfig();
  return {
    reportUri: cspReportUri(),
    hsts: { enabled: hsts.enabled, header: hsts.enabled ? hstsHeader() : '' },
    permissionsPolicy: PERMISSIONS_POLICY,
    ...cspReportSettings(),
  };
};

const statsOf = async (): Promise<CspReportStats> => {
  const since = new Date(Date.now() - DAY_MS);
  const [row] = await CspViolation.aggregate<CspReportStats>([
    {
      $group: {
        _id: null,
        distinct: { $sum: 1 },
        occurrences: { $sum: '$count' },
        last24h: { $sum: { $cond: [{ $gte: ['$lastSeenAt', since] }, 1, 0] } },
        enforced: { $sum: { $cond: [{ $eq: ['$disposition', 'enforce'] }, 1, 0] } },
        reportOnly: { $sum: { $cond: [{ $eq: ['$disposition', 'report'] }, 1, 0] } },
      },
    },
    { $project: { _id: 0 } },
  ]);
  return row ?? { distinct: 0, occurrences: 0, last24h: 0, enforced: 0, reportOnly: 0 };
};

export const listCspReports = async (f: CspReportFilters) => {
  const re = f.search ? new RegExp(escapeRegex(f.search), 'i') : null;
  const filter = {
    ...(f.directive && { directive: f.directive }),
    ...(f.disposition !== 'all' && { disposition: f.disposition }),
    ...(re && { $or: [{ blockedUri: re }, { documentUri: re }, { sourceFile: re }] }),
  };
  const [docs, total, stats, directives] = await Promise.all([
    CspViolation.find(filter).sort({ lastSeenAt: -1, _id: -1 }).skip(skipFor(f)).limit(f.limit).lean() as unknown as Promise<Doc[]>,
    CspViolation.countDocuments(filter),
    statsOf(),
    CspViolation.distinct('directive') as Promise<string[]>,
  ]);
  return {
    reports: docs.map(view),
    total,
    page: f.page,
    pages: Math.ceil(total / f.limit),
    stats,
    config: securityHeadersConfig(),
    directives: directives.sort(),
  };
};
