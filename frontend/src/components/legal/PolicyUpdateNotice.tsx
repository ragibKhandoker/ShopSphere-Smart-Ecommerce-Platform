import type { PendingAcceptanceResponse } from '@shopsphere/shared';
import { FileCheck2, Loader2 } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { legalApi } from '../../api/legalApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';

type Policies = PendingAcceptanceResponse['policies'];

/**
 * Asks a signed-in customer or seller to agree to a policy they haven't agreed to yet: a new one, an important change, or
 * after signing up with Google (docs/LEGAL_PAGES.md). It never blocks the page, and nothing counts as agreed until they
 * press Accept. "Later" hides it until the next visit.
 */
export default function PolicyUpdateNotice() {
  const { user } = useAuth();
  const { notify } = useShop();
  const { pathname } = useLocation();
  const [policies, setPolicies] = useState<Policies>([]);
  const [busy, setBusy] = useState(false);
  const userId = user && user.role !== 'admin' ? (user.id ?? '') : '';

  useEffect(() => {
    setPolicies([]);
    if (!userId) return;
    let alive = true;
    legalApi
      .pending()
      .then((res) => alive && setPolicies(res.policies))
      // Asked again at the next visit.
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId]);

  // Nothing in the way of an order.
  if (!policies.length || pathname.startsWith('/checkout')) return null;

  const accept = async () => {
    setBusy(true);
    try {
      for (const p of policies) await legalApi.accept(p.slug, p.version);
      setPolicies([]);
      notify('Thank you. Your choice is saved.', { variant: 'success' });
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
      // Some may be saved, or a newer version was published meanwhile.
      await legalApi
        .pending()
        .then((res) => setPolicies(res.policies))
        .catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  const updated = policies.some((p) => p.previouslyAccepted);
  const notes = policies.map((p) => p.previouslyAccepted && p.changeNote).filter(Boolean);
  return (
    <aside className="policy-notice" aria-label="Policies to review">
      <div className="container policy-notice__inner">
        <FileCheck2 size={22} aria-hidden="true" />
        <div className="policy-notice__text">
          <strong>{updated ? 'We’ve updated our policies' : 'Please review our policies'}</strong>
          <p>
            Read the{' '}
            {policies.map((p, i) => (
              <Fragment key={p.slug}>
                {i > 0 && (i === policies.length - 1 ? ' and the ' : ', the ')}
                <Link to={p.path}>{p.title}</Link>
              </Fragment>
            ))}
            {notes.length > 0 && <>. What changed: {notes.join(' ')}</>}
            {notes.length === 0 && '.'}
          </p>
        </div>
        <div className="policy-notice__actions">
          <button type="button" className="btn btn--primary btn--sm" onClick={accept} disabled={busy}>
            {busy && <Loader2 size={15} className="spin" aria-hidden="true" />} I have read and accept
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPolicies([])} disabled={busy}>
            Later
          </button>
        </div>
      </div>
    </aside>
  );
}
