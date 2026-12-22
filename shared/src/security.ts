// Content-Security-Policy violation reports (docs/SECURITY_HEADERS.md). Browsers post them to
// /api/v1/security/csp-report when a policy blocks something (or would, in Report-Only mode). The server keeps
// one record per kind of violation with a count, without query strings, code samples or anything personal.
import type { IsoDate, PaginatedResponse } from './common.ts';

/** enforce: the browser blocked it. report: Report-Only mode, it was allowed but would be blocked. */
export type CspDisposition = 'enforce' | 'report';

export interface CspViolation {
  id: string;
  /** The directive that refused it, e.g. "script-src-elem". */
  directive: string;
  /** What was refused: "inline", "eval", "data:", or an origin and path without query string. */
  blockedUri: string;
  /** The page, as origin and path. */
  documentUri: string;
  /** The file that tried, when the browser says. */
  sourceFile: string;
  line: number | null;
  column: number | null;
  disposition: CspDisposition;
  /** How many times browsers reported it. */
  count: number;
  firstSeenAt: IsoDate;
  lastSeenAt: IsoDate;
}

export interface CspReportStats {
  /** Different violations kept. */
  distinct: number;
  /** Reports received for them. */
  occurrences: number;
  /** Violations seen in the last 24 hours. */
  last24h: number;
  /** Blocked by an enforced policy. */
  enforced: number;
  /** Only reported (Report-Only). */
  reportOnly: number;
}

/** What the API's own headers are set to: read only, for the admin page. */
export interface SecurityHeadersConfig {
  /** Where browsers send reports; null when reporting is off. */
  reportUri: string | null;
  hsts: { enabled: boolean; header: string };
  permissionsPolicy: string;
  /** Days a violation is kept after it was last seen. */
  retentionDays: number;
  /** At most this many different violations are kept; new kinds beyond it are dropped. */
  maxDistinct: number;
}

/** GET /api/v1/security/csp-reports */
export interface CspReportQuery {
  /** Part of the blocked address, page or file. */
  search?: string;
  directive?: string;
  disposition?: 'all' | CspDisposition;
  page?: number;
  limit?: number;
}

export type CspReportListResponse = PaginatedResponse<'reports', CspViolation> & {
  stats: CspReportStats;
  config: SecurityHeadersConfig;
  /** The directives seen, for the filter. */
  directives: string[];
};
