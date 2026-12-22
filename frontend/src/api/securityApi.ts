// Security headers (/api/v1/security). Browsers post violation reports themselves; this is the admin's view of
// them, with the API's own header settings.
import type { CspReportListResponse, CspReportQuery } from '@shopsphere/shared';
import { request, toQuery } from './client.ts';

export const securityApi = {
  cspReports: (query: CspReportQuery) => request<CspReportListResponse>(`/security/csp-reports${toQuery(query)}`),
};
