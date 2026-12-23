import type { ModerationHistoryEntry, SellerModerationSummary } from '@shopsphere/shared';
import { AlertTriangle, CheckCircle2, Clock, FileCheck2, History, Loader2, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { sellerModerationApi } from '../../api/moderationApi.ts';
import { AUDIT_LABELS, CATEGORY_LABELS, ModerationStatusBadge, when } from '../moderation/moderationUi.tsx';

// Seller > Edit product: where the listing stands in moderation, what to fix, and its history.
// Sellers see the policy area and a message for each problem, never the internal rules or matched words.

const ICONS = {
  approved: CheckCircle2,
  checking: Loader2,
  pending_review: Clock,
  flagged: AlertTriangle,
  changes_requested: AlertTriangle,
  rejected: XCircle,
} as const;

/** What happens next, in the seller's terms. */
const NEXT_STEP: Partial<Record<SellerModerationSummary['status'], string>> = {
  checking: 'We’re checking the listing. This usually takes a few seconds.',
  pending_review: 'An administrator will look at it soon. You’ll get a notification when it’s decided. You can still edit it; that sends it to be checked again.',
  flagged: 'It isn’t visible to shoppers yet. Fix the points below and save to have it checked again.',
  changes_requested: 'Make the changes below and save: the listing is checked again automatically.',
  rejected: 'It isn’t visible to shoppers. If you can fix the problem, edit the listing and save to submit it again.',
};

export default function ModerationStatusPanel({ productId, summary }: { productId: string; summary: SellerModerationSummary }) {
  const [current, setCurrent] = useState(summary);
  const [history, setHistory] = useState<ModerationHistoryEntry[] | null>(null);
  const [historyError, setHistoryError] = useState(false);

  // While the automatic check runs, ask again every few seconds.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      sellerModerationApi
        .listing(productId)
        .then((res) => {
          if (!alive) return;
          setCurrent(res.listing.moderation);
          setHistory(res.history);
          setHistoryError(false);
          if (res.listing.moderation.status === 'checking') timer = setTimeout(load, 3000);
        })
        .catch(() => alive && setHistoryError(true));
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [productId]);

  const Icon = ICONS[current.status];
  const requirements = current.reasons.map((r) => r.requirements).filter((r): r is NonNullable<typeof r> => Boolean(r));
  const documents = [...new Set(requirements.flatMap((r) => r.documentation))];

  return (
    <section className={`mod-seller is-${current.status}`} aria-labelledby="mod-seller-title" aria-live="polite">
      <header className="mod-seller__head">
        <Icon size={20} aria-hidden="true" className={current.status === 'checking' ? 'spin' : undefined} />
        <div>
          <h3 id="mod-seller-title">
            Listing review <ModerationStatusBadge status={current.status} />
          </h3>
          <p>{current.message}</p>
        </div>
      </header>

      {NEXT_STEP[current.status] && <p className="mod-seller__next">{NEXT_STEP[current.status]}</p>}

      {current.feedback && (
        <div className="mod-seller__feedback">
          <strong>Note from the review team</strong>
          <p>{current.feedback}</p>
        </div>
      )}

      {current.reasons.length > 0 && current.status !== 'approved' && (
        <div>
          <strong className="mod-seller__label">What to look at</strong>
          <ul className="mod-seller__reasons">
            {current.reasons.map((r, i) => (
              <li key={i}>
                <span className={`mod-chip is-${r.category}`}>{CATEGORY_LABELS[r.category]}</span>
                <span>
                  {r.message}
                  {r.policyReference && <small className="mod-sub">Policy: {r.policyReference}</small>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {requirements.length > 0 && current.status !== 'approved' && (
        <div className="mod-seller__requirements">
          <strong className="mod-seller__label">
            <FileCheck2 size={15} aria-hidden="true" /> Restricted product: what’s needed
          </strong>
          <ul>
            {requirements.some((r) => r.sellerVerification) && <li>Your shop must be verified for this kind of product.</li>}
            {documents.map((d) => (
              <li key={d}>{d}</li>
            ))}
            {requirements.some((r) => r.adminApproval) && <li>An administrator approves the listing before it goes live.</li>}
          </ul>
          {documents.length > 0 && <small className="mod-sub">Keep these ready: the reviewing administrator may ask you for them.</small>}
        </div>
      )}

      <details className="mod-seller__history">
        <summary>
          <History size={15} aria-hidden="true" /> Review history
        </summary>
        {historyError ? (
          <p className="mod-muted">The history couldn’t be loaded. Refresh the page to try again.</p>
        ) : !history ? (
          <p className="mod-muted">Loading…</p>
        ) : history.length === 0 ? (
          <p className="mod-muted">No review history yet: this listing was published before automatic checks.</p>
        ) : (
          <ol className="mod-timeline">
            {history.map((e) => (
              <li key={e.id}>
                <span className="mod-timeline__when">{when(e.at)}</span>
                <div>
                  <strong>{AUDIT_LABELS[e.action]}</strong> {e.newStatus && <ModerationStatusBadge status={e.newStatus} />}
                  {e.reason && <p>{e.reason}</p>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </details>
    </section>
  );
}
