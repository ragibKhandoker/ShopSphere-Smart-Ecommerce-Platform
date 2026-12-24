import { Download } from 'lucide-react';
import { useState } from 'react';
import { saveFile } from '../../../../api/accountDataApi.ts';
import { readApiError } from '../../../../utils/accountValidation.ts';
import { toast } from '../../../../utils/toast.ts';

// "CSV" on a section: the same rows, with the same filters, worked out again on the server. No customer is in the file.
export default function CsvButton({ download, label }: { download: () => Promise<{ blob: Blob; fileName: string }>; label: string }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const { blob, fileName } = await toast.promise(download(), {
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
    <button type="button" className="btn btn--ghost btn--sm" onClick={run} disabled={busy} aria-label={`Download ${label} as CSV`}>
      <Download size={15} aria-hidden="true" /> {busy ? 'Preparing…' : 'CSV'}
    </button>
  );
}
