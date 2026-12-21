import { Download } from 'lucide-react';
import { useState } from 'react';
import { saveFile } from '../../../../api/accountDataApi.ts';
import { useShop } from '../../../../context/ShopContext.tsx';
import { readApiError } from '../../../../utils/accountValidation.ts';

// "CSV" on a section: the same rows, with the same filters, worked out again on the server. No customer is in the file.
export default function CsvButton({ download, label }: { download: () => Promise<{ blob: Blob; fileName: string }>; label: string }) {
  const { notify } = useShop();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const { blob, fileName } = await download();
      saveFile(blob, fileName);
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t download the file', variant: 'info' });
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
