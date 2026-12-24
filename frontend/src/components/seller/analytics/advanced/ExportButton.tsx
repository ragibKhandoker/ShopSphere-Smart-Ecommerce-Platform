import { Download } from 'lucide-react';
import { useState } from 'react';
import { saveFile } from '../../../../api/accountDataApi.ts';
import { sellerAnalyticsApi } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsExportSection, AnalyticsQuery } from '../../../../types/analytics.ts';
import { readApiError } from '../../../../utils/accountValidation.ts';
import { toast } from '../../../../utils/toast.ts';

// "CSV" on a section: the same figures as a spreadsheet, worked out again on the server for this shop only.
export default function ExportButton({ query, section, extra, label }: { query: AnalyticsQuery; section: AnalyticsExportSection; extra?: Record<string, string | undefined>; label: string }) {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const { blob, fileName } = await toast.promise(sellerAnalyticsApi.export(query, section, extra), {
        loading: `Preparing ${label}…`,
        success: (file) => `${file.fileName} is in your downloads.`,
        successTitle: 'File downloaded',
        error: (err) => readApiError(err).message,
        errorTitle: 'Couldn’t download the file',
      });
      saveFile(blob, fileName);
    } catch {
      // The toast says why.
    } finally {
      setBusy(false);
    }
  };
  return (
    <button type="button" className="btn btn--ghost btn--sm" onClick={download} disabled={busy} aria-label={`Download ${label} as CSV`}>
      <Download size={15} aria-hidden="true" /> {busy ? 'Preparing…' : 'CSV'}
    </button>
  );
}
