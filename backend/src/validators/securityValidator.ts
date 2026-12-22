import type { CspReportQuery } from '@shopsphere/shared';
import * as z from 'zod';
import { CSP_DISPOSITIONS } from '../models/CspViolation.ts';
import { choice, optionalInUrl, paging, searchText } from './commonValidator.ts';

// Content-Security-Policy reports (/api/v1/security). Browsers send two formats:
//   report-uri (older):  { "csp-report": { "document-uri": …, "blocked-uri": …, "effective-directive": … } }
//                        Content-Type: application/csp-report
//   Reporting API:       [{ "type": "csp-violation", "body": { "documentURL": …, "blockedURL": …, … } }, …]
//                        Content-Type: application/reports+json
// Both become a list of the same plain fields. Anything else in a report (the policy text, code samples,
// referrer, user agent) is dropped here and never stored.

const text = (max: number) => z.string().max(4_000).transform((v) => v.slice(0, max)).optional();
const position = z.coerce.number().int().min(0).max(10_000_000).optional().catch(undefined);

export interface CspReport {
  documentUrl: string;
  blockedUrl: string;
  directive: string;
  disposition: string;
  sourceFile: string;
  line?: number;
  column?: number;
}

const legacy = z
  .object({
    'csp-report': z.object({
      'document-uri': text(2_000),
      'blocked-uri': text(2_000),
      'effective-directive': text(80),
      'violated-directive': text(200),
      disposition: text(20),
      'source-file': text(2_000),
      'line-number': position,
      'column-number': position,
    }),
  })
  .transform(({ 'csp-report': r }): CspReport[] => [
    {
      documentUrl: r['document-uri'] ?? '',
      blockedUrl: r['blocked-uri'] ?? '',
      // Older browsers give only violated-directive, with its sources after a space.
      directive: r['effective-directive'] || (r['violated-directive'] ?? '').split(' ')[0],
      disposition: r.disposition ?? 'enforce',
      sourceFile: r['source-file'] ?? '',
      line: r['line-number'],
      column: r['column-number'],
    },
  ]);

const reportingApi = z
  .array(
    z.object({
      type: z.string().max(40),
      body: z
        .object({
          documentURL: text(2_000),
          blockedURL: text(2_000),
          effectiveDirective: text(80),
          disposition: text(20),
          sourceFile: text(2_000),
          lineNumber: position,
          columnNumber: position,
        })
        .optional(),
    }),
  )
  .min(1)
  .max(20, 'At most 20 reports at a time')
  .transform((list): CspReport[] =>
    list
      // The same endpoint may get other report types (deprecations, interventions): not ours.
      .filter((r) => r.type === 'csp-violation' && r.body)
      .map(({ body: b }) => ({
        documentUrl: b?.documentURL ?? '',
        blockedUrl: b?.blockedURL ?? '',
        directive: b?.effectiveDirective ?? '',
        disposition: b?.disposition ?? 'enforce',
        sourceFile: b?.sourceFile ?? '',
        line: b?.lineNumber,
        column: b?.columnNumber,
      })),
  );

// POST /api/v1/security/csp-report
export const cspReportRequest = {
  body: z.union([legacy, reportingApi], 'Not a Content-Security-Policy report'),
};

const DISPOSITION_FILTERS = ['all', ...CSP_DISPOSITIONS] as const;

// GET /api/v1/security/csp-reports?search=&directive=&disposition=&page=&limit=
const listQuery = z.object({
  search: searchText,
  directive: optionalInUrl(
    z
      .string('directive must be a text')
      .regex(/^[a-z-]{3,40}$/, 'directive must be a CSP directive name, e.g. script-src')
      .optional(),
  ),
  disposition: choice('disposition', DISPOSITION_FILTERS, 'all'),
  ...paging(20, 100),
}) satisfies z.ZodType<CspReportQuery>;

export const listCspReportsRequest = { query: listQuery };
export type CspReportFilters = z.output<typeof listQuery>;
