import type { PhotoCheckResponse } from '@shopsphere/shared';
import { AlertTriangle, CheckCircle2, Info, Loader2, ScanSearch } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { photoCheckApi } from '../../api/moderationApi.ts';
import { readApiError } from '../../utils/accountValidation.ts';

// Seller product form: "Check photo" looks for the photo among existing products before the listing is saved
// (docs/COPIED_PHOTOS.md). The photo is fingerprinted on the server; the seller only ever learns about matches among
// their own listings, never another seller's.

type Result = Omit<PhotoCheckResponse, 'success'>;

export default function PhotoDuplicateCheck({ imageUrl, productId, disabled }: { imageUrl: string; productId?: string; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState('');
  const link = imageUrl.trim();
  const valid = /^https?:\/\/\S+$/i.test(link);

  // A new link: the old result no longer applies.
  useEffect(() => {
    setResult(null);
    setError('');
  }, [link]);

  const check = async () => {
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const { success: _ok, ...res } = await photoCheckApi.check({ imageUrl: link, ...(productId && { productId }) });
      setResult(res);
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const own = result?.matches.filter((m) => m.relation === 'own' && m.productId) ?? [];
  const tone = !result ? '' : !result.duplicateDetected ? 'ok' : result.matches[0]?.relation === 'own' ? 'own' : 'review';

  return (
    <div className="photo-check">
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => void check()} disabled={disabled || busy || !valid}>
        {busy ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <ScanSearch size={15} aria-hidden="true" />} {busy ? 'Checking photo…' : 'Check photo'}
      </button>
      <div aria-live="polite">
        {error && (
          <p className="photo-check__result is-error" role="alert">
            <AlertTriangle size={16} aria-hidden="true" /> {error}
          </p>
        )}
        {result && (
          <div className={`photo-check__result is-${tone}`}>
            {tone === 'ok' ? <CheckCircle2 size={16} aria-hidden="true" /> : tone === 'own' ? <Info size={16} aria-hidden="true" /> : <AlertTriangle size={16} aria-hidden="true" />}
            <div>
              <p>{result.message}</p>
              {own.length > 0 && (
                <ul>
                  {own.slice(0, 3).map((m) => (
                    <li key={m.productId}>
                      <Link to={`/seller/products/${m.productId}/edit`}>{m.productTitle || 'Your listing'}</Link>
                    </li>
                  ))}
                </ul>
              )}
              {tone === 'own' && <p className="photo-check__hint">Use a different photo for this listing, or remove the duplicate.</p>}
              {tone === 'review' && <p className="photo-check__hint">You can replace the link with another photo, or keep it: a moderator will look at the listing.</p>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
