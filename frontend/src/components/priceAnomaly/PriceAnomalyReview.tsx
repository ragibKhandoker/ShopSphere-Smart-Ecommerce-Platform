import type { PriceAnomalyDetailResponse, PriceReviewAction } from '@shopsphere/shared';
import { AlertCircle, ArrowLeft, Ban, CheckCircle2, ExternalLink, Loader2, MessageCircleQuestion, NotebookPen, X, XCircle } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { priceAnomalyApi } from '../../api/priceAnomalyApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { Deviation, REVIEW_LABELS, ReviewBadge, RiskBadge, TYPE_LABELS, money, when } from './priceAnomalyUi.tsx';

// Admin > Price anomalies > one alert: how the price compares, why it was flagged, the seller's explanation, the price
// history, and the five review actions. Reject and request clarification need a reason, which the seller reads.

const ACTIONS: Record<PriceReviewAction, { title: string; label: string; hint: string; needsReason: boolean; tone: 'primary' | 'danger' | 'ghost' }> = {
  approve: { title: 'Approve the price', label: 'Approve', hint: 'Optional note for the seller. A listing held only for its price goes live.', needsReason: false, tone: 'primary' },
  reject: { title: 'Reject the listing', label: 'Reject', hint: 'Why it is rejected. The seller reads this; keep it about the price, without accusations.', needsReason: true, tone: 'danger' },
  request_clarification: { title: 'Ask the seller about the price', label: 'Request clarification', hint: 'What the seller should explain or correct. They read this.', needsReason: true, tone: 'ghost' },
  false_positive: { title: 'Mark as false positive', label: 'False positive', hint: 'The price is fine; the detection was wrong. Internal note (optional).', needsReason: false, tone: 'ghost' },
  note: { title: 'Add an internal note', label: 'Add note', hint: 'Only admins see notes.', needsReason: true, tone: 'primary' },
};

const COMPARISON_TEXT: Record<string, string> = {
  brand_model: 'Same brand and model',
  subcategory_specs: 'Same category and specifications',
  subcategory: 'Same category',
  category: 'Wider category',
  none: 'No comparable products',
};

function ReviewDialog({ action, busy, error, onSubmit, onCancel }: { action: PriceReviewAction; busy: boolean; error: string; onSubmit: (reason: string) => void; onCancel: () => void }) {
  const a = ACTIONS[action];
  const [reason, setReason] = useState('');
  const titleId = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onCancel();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);
  const min = action === 'note' ? 1 : a.needsReason ? 5 : 0;
  const tooShort = reason.trim().length < min;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!tooShort) onSubmit(reason.trim());
  };
  return (
    <div className="mod-overlay" onClick={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <form className="mod-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={submit}>
        <header>
          <h3 id={titleId}>{a.title}</h3>
          <button type="button" className="mod-icon-btn" onClick={onCancel} disabled={busy} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        <label className="mod-field">
          <span>
            {action === 'note' ? 'Note' : a.needsReason ? 'Reason' : 'Note'} {a.needsReason && <em aria-hidden="true">*</em>}
          </span>
          <textarea ref={box} rows={4} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} required={a.needsReason} aria-describedby={`${titleId}-hint`} />
          <small id={`${titleId}-hint`}>{a.hint}</small>
        </label>
        {error && (
          <p className="mod-error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={`btn ${a.tone === 'danger' ? 'btn--danger' : a.tone === 'ghost' ? 'btn--ghost' : 'btn--primary'}`} disabled={busy || tooShort}>
            {busy && <Loader2 size={15} className="spin" aria-hidden="true" />} {a.label}
          </button>
        </footer>
      </form>
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="mod-dl__row">
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

export default function PriceAnomalyReview({ alertId, onBack, onChanged }: { alertId: string; onBack: () => void; onChanged: () => void }) {
  const { notify } = useShop();
  const [data, setData] = useState<PriceAnomalyDetailResponse | null>(null);
  const [error, setError] = useState('');
  const [action, setAction] = useState<PriceReviewAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const load = useCallback(
    (signal?: AbortSignal) =>
      priceAnomalyApi
        .detail(alertId, signal)
        .then((res) => {
          setData(res);
          setError('');
        })
        .catch((err) => {
          if (!signal?.aborted) setError(readApiError(err).message);
        }),
    [alertId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const submit = async (reason: string) => {
    if (!action) return;
    setBusy(true);
    setActionError('');
    try {
      const res = await priceAnomalyApi.review(alertId, { action, ...(reason && { reason }) });
      notify(res.message, { title: action === 'note' ? 'Note added' : REVIEW_LABELS[res.item.reviewStatus] });
      setAction(null);
      onChanged();
      await load();
    } catch (err) {
      setActionError(readApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const item = data?.item;
  const d = data?.details;
  return (
    <section className="mod-review pa-detail" aria-labelledby="pa-detail-title">
      <div className="mod-review__top">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden="true" /> All price alerts
        </button>
        {item && (
          <Link to={`/product/${item.productSlug ?? item.productId}`} className="btn btn--ghost btn--sm" target="_blank" rel="noreferrer">
            <ExternalLink size={15} aria-hidden="true" /> Product page
          </Link>
        )}
      </div>

      {error ? (
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()}>
            Try again
          </button>
        </div>
      ) : !item || !data ? (
        <div className="sa-skeleton sa-skeleton--table" aria-hidden="true" />
      ) : (
        <>
          <div className="mod-review__head">
            <div className="pa-detail__product">
              {item.image ? <img src={item.image} alt="" width={64} height={64} /> : <span className="mod-listing__noimg" aria-hidden="true" />}
              <div>
                <h3 id="pa-detail-title">{item.productTitle || 'Deleted product'}</h3>
                <p className="pa-muted">
                  {item.sellerName} · {item.category} · flagged {when(item.flaggedAt)}
                  {item.detectionCount > 1 && ` · detected ${item.detectionCount} times`}
                </p>
              </div>
            </div>
            <div className="mod-review__state">
              <RiskBadge level={item.riskLevel} score={item.riskScore} />
              <ReviewBadge status={item.reviewStatus} />
              {item.listingStatus && <span className="mod-chip">Listing: {item.listingStatus.replace(/_/g, ' ')}</span>}
            </div>
          </div>

          <div className="pa-compare" aria-label="Price comparison">
            <div>
              <span>Listed price</span>
              <strong>{money(item.listedPrice)}</strong>
              {item.previousPrice !== null && <small>was {money(item.previousPrice)}</small>}
            </div>
            <div>
              <span>Reference median</span>
              <strong>{money(item.referenceMedianPrice)}</strong>
              {item.typicalRange && (
                <small>
                  typical {money(item.typicalRange.low)} – {money(item.typicalRange.high)}
                </small>
              )}
            </div>
            <div>
              <span>Deviation</span>
              <strong>
                <Deviation value={item.deviationPercentage} />
              </strong>
              {item.priceChangePercentage !== null && (
                <small>
                  price change <Deviation value={item.priceChangePercentage} />
                </small>
              )}
            </div>
            <div>
              <span>Risk score</span>
              <strong>{item.riskScore}/100</strong>
              <small>{TYPE_LABELS[item.anomalyType]}</small>
            </div>
          </div>

          <div className="mod-review__grid">
            <div className="mod-card">
              <h4>Why it was flagged</h4>
              <ul className="pa-reasons">
                {item.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
              <h4>Seller’s explanation</h4>
              {item.sellerExplanation ? <blockquote className="pa-quote">{item.sellerExplanation}</blockquote> : <p className="pa-muted">The seller didn’t explain the price.</p>}
              {data.otherFindings > 0 && (
                <p className="mod-note">
                  <AlertCircle size={16} aria-hidden="true" />
                  The listing has {data.otherFindings} other moderation finding{data.otherFindings === 1 ? '' : 's'}: approving the price won’t publish it until {data.otherFindings === 1 ? 'that is' : 'those are'} decided in Listing moderation.
                </p>
              )}
            </div>
            <div className="mod-card">
              <h4>How it was compared</h4>
              <dl className="mod-dl">
                <Row label="Comparable products">{d ? `${d.comparableCount} (${COMPARISON_TEXT[d.comparisonLevel] ?? d.comparisonLevel})` : '—'}</Row>
                <Row label="Confidence">{Math.round(item.confidence * 100)}%</Row>
                <Row label="Condition">{d?.condition ?? '—'}</Row>
                <Row label="Specifications">{d?.specs.length ? d.specs.join(', ') : 'None found'}</Row>
                <Row label="Robust z (log)">{d?.robustZ ?? '—'}</Row>
                <Row label="Statistical range">{d ? (d.extremeOutlier ? 'Extreme outlier' : d.outsideIqr ? 'Outside the IQR fences' : 'Within range') : '—'}</Row>
                <Row label="Promotion">{d?.promotion ? 'Yes, discount from a usual regular price' : 'No'}</Row>
                <Row label="Price changes (24 h)">{d?.priceChangesLast24h ?? 0}</Row>
              </dl>
              {data.adminReview && (
                <p className="pa-muted pa-small">
                  Last decision: <strong>{data.adminReview.decision.replace('_', ' ')}</strong> by {data.adminReview.reviewerName || 'an admin'} on {when(data.adminReview.reviewedAt)}
                  {data.adminReview.reason && ` — “${data.adminReview.reason}”`}
                </p>
              )}
            </div>
          </div>

          <div className="mod-review__grid">
            <div className="mod-card">
              <h4>Price history</h4>
              {data.history.length === 0 ? (
                <p className="pa-muted">No price changes recorded.</p>
              ) : (
                <div className="aia-scroll">
                  <table className="aia-table mod-table">
                    <thead>
                      <tr>
                        <th scope="col">When</th>
                        <th scope="col">From</th>
                        <th scope="col">To</th>
                        <th scope="col">Change</th>
                        <th scope="col">By</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.history.map((h) => (
                        <tr key={h.id}>
                          <td className="mod-nowrap">{when(h.at)}</td>
                          <td>{money(h.previousPrice)}</td>
                          <td>{money(h.newPrice)}</td>
                          <td>
                            <Deviation value={h.changePercentage} />
                          </td>
                          <td>{h.changedBy}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="mod-card">
              <h4>Internal notes</h4>
              {data.notes.length === 0 ? (
                <p className="pa-muted">No notes yet.</p>
              ) : (
                <ul className="pa-notes">
                  {data.notes.map((n, i) => (
                    <li key={`${n.at}-${i}`}>
                      <p>{n.text}</p>
                      <small>
                        {n.byName || 'Admin'} · {when(n.at)}
                      </small>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="mod-actions" role="group" aria-label="Review actions">
            <button type="button" className="btn btn--primary btn--sm" onClick={() => setAction('approve')} disabled={busy}>
              <CheckCircle2 size={15} aria-hidden="true" /> Approve
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAction('request_clarification')} disabled={busy || !item.sellerId}>
              <MessageCircleQuestion size={15} aria-hidden="true" /> Request clarification
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAction('false_positive')} disabled={busy}>
              <XCircle size={15} aria-hidden="true" /> False positive
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAction('note')} disabled={busy}>
              <NotebookPen size={15} aria-hidden="true" /> Add note
            </button>
            <button type="button" className="btn btn--danger btn--sm" onClick={() => setAction('reject')} disabled={busy || !item.sellerId}>
              <Ban size={15} aria-hidden="true" /> Reject
            </button>
          </div>
        </>
      )}

      {action && (
        <ReviewDialog
          action={action}
          busy={busy}
          error={actionError}
          onSubmit={(reason) => void submit(reason)}
          onCancel={() => {
            setAction(null);
            setActionError('');
          }}
        />
      )}
    </section>
  );
}
