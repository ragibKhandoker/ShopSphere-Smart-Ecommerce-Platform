import { Download } from 'lucide-react';
import { useState } from 'react';
import { saveFile } from '../../../../api/accountDataApi.ts';
import { sellerAnalyticsApi } from '../../../../api/sellerAnalyticsApi.ts';
import { useShop } from '../../../../context/ShopContext.tsx';
import type { AnalyticsExportSection, AnalyticsQuery } from '../../../../types/analytics.ts';
import { readApiError } from '../../../../utils/accountValidation.ts';

// "CSV" on a section: the same figures as a spreadsheet, worked out again on the server for this shop only.
export default function ExportButton({ query, section, extra, label }: { query: AnalyticsQuery; section: AnalyticsExportSection; extra?: Record<string, string | undefined>; label: string }) {
  const { notify } = useShop();
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const { blob, fileName } = await sellerAnalyticsApi.export(query, section, extra);
      saveFile(blob, fileName);
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t download the file', variant: 'info' });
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
