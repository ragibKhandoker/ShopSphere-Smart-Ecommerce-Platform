import type { ModerationListingDetail } from '@shopsphere/shared';
import { AlertCircle, ArrowLeft, ArrowUpRight, Ban, Bot, CheckCircle2, ExternalLink, Loader2, PencilLine, RefreshCw, ShieldQuestion, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { moderationApi, type ListingDecision } from '../../api/moderationApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatPrice } from '../../utils/format.js';
import { ACTION_LABELS, AUDIT_LABELS, CATEGORY_LABELS, CategoryChips, ModerationStatusBadge, STATUS_LABELS, SeverityBadge, pct, when } from './moderationUi.tsx';

// Admin > Listing moderation > one listing: everything a moderator needs to decide, and the four decisions.
// Rejecting and requesting changes need a reason (the seller reads it); escalating needs a note (internal).

const DECISIONS: Record<ListingDecision, { title: string; label: string; needsReason: boolean; hint: string; tone: 'primary' | 'danger' | 'ghost' }> = {
  approve: { title: 'Approve this listing?', label: 'Approve', needsReason: false, hint: 'Optional note for the seller.', tone: 'primary' },
  reject: { title: 'Reject this listing', label: 'Reject', needsReason: true, hint: 'Why it is rejected. The seller reads this; don’t quote internal rules.', tone: 'danger' },
  'request-changes': { title: 'Request changes', label: 'Request changes', needsReason: true, hint: 'What the seller has to change. They read this.', tone: 'primary' },
  escalate: { title: 'Escalate for further review', label: 'Escalate', needsReason: true, hint: 'Internal note for the next reviewer. The seller doesn’t see it.', tone: 'ghost' },
};

function DecisionDialog({ decision, busy, error, onSubmit, onCancel }: { decision: ListingDecision; busy: boolean; error: string; onSubmit: (reason: string) => void; onCancel: () => void }) {
  const d = DECISIONS[decision];
  const [reason, setReason] = useState('');
  const titleId = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onCancel();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);
  const tooShort = d.needsReason && reason.trim().length < 5;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!tooShort) onSubmit(reason.trim());
  };
  return (
    <div className="mod-overlay" onClick={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <form className="mod-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={submit}>
        <header>
          <h3 id={titleId}>{d.title}</h3>
          <button type="button" className="mod-icon-btn" onClick={onCancel} disabled={busy} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        <label className="mod-field">
          <span>
            {d.needsReason ? 'Reason' : 'Note'} {d.needsReason && <em aria-hidden="true">*</em>}
          </span>
          <textarea ref={box} rows={4} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} required={d.needsReason} aria-describedby={`${titleId}-hint`} />
          <small id={`${titleId}-hint`}>{d.hint}</small>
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
          <button type="submit" className={`btn ${d.tone === 'danger' ? 'btn--danger' : d.tone === 'ghost' ? 'btn--ghost' : 'btn--primary'}`} disabled={busy || tooShort}>
            {busy && <Loader2 size={15} className="spin" aria-hidden="true" />} {d.label}
          </button>
        </footer>
      </form>
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="mod-dl__row">
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

export default function ListingReview({ productId, onBack, onChanged }: { productId: string; onBack: () => void; onChanged: () => void }) {
  const { notify } = useShop();
  const [listing, setListing] = useState<ModerationListingDetail | null>(null);
  const [error, setError] = useState('');
  const [decision, setDecision] = useState<ListingDecision | null>(null);
  const [busy, setBusy] = useState(false);
  const [decisionError, setDecisionError] = useState('');
  const [photo, setPhoto] = useState(0);

  const load = useCallback(
    (signal?: AbortSignal) =>
      moderationApi
        .listing(productId, signal)
        .then((res) => {
          setListing(res.listing);
          setError('');
        })
        .catch((err) => {
          if (!signal?.aborted) setError(readApiError(err).message);
        }),
    [productId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // Still being checked by the AI provider: look again shortly.
  useEffect(() => {
    if (listing?.status !== 'checking') return;
    const t = setTimeout(() => void load(), 3000);
    return () => clearTimeout(t);
  }, [listing, load]);

  const submit = async (reason: string) => {
    if (!decision) return;
    setBusy(true);
    setDecisionError('');
    try {
      const res = await moderationApi.decide(productId, decision, reason);
      notify(res.message, { title: STATUS_LABELS[res.status] });
      setDecision(null);
      onChanged();
      await load();
    } catch (err) {
      const e = readApiError(err);
      setDecisionError(e.message);
      // Checked or decided meanwhile: show the current state.
      if ((err as { code?: string }).code === 'MODERATION_STATE_CHANGED') void load();
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return (
      <div className="mod-review">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden="true" /> Back to the queue
        </button>
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()}>
            <RefreshCw size={14} aria-hidden="true" /> Try again
          </button>
        </div>
      </div>
    );
  }
  if (!listing) {
    return (
      <div className="mod-review" aria-busy="true">
        <div className="sa-skeleton sa-skeleton--table" />
      </div>
    );
  }

  const p = listing.product;
  const held = listing.hits.filter((h) => h.appliedAction !== 'allow');
  const warnings = listing.hits.filter((h) => h.appliedAction === 'allow');

  return (
    <div className="mod-review">
      <div className="mod-review__top">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden="true" /> Back to the queue
        </button>
        <Link to={`/product/${p.id}`} className="btn btn--ghost btn--sm" target="_blank" rel="noreferrer">
          <ExternalLink size={14} aria-hidden="true" /> Product page
        </Link>
      </div>

      <header className="mod-review__head">
        <div>
          <h3>{p.title}</h3>
          <p className="mod-muted">
            {p.brand && `${p.brand} · `}
            {p.category}
            {p.sku && ` · SKU ${p.sku}`} · listed {when(p.createdAt)}
          </p>
        </div>
        <div className="mod-review__state">
          <ModerationStatusBadge status={listing.status} />
          <span className="mod-score" title="Risk score: the weighted severity of what was found (0-100)">
            Risk {listing.score}/100
          </span>
        </div>
      </header>

      <div className="mod-actions" role="group" aria-label="Decisions">
        <button type="button" className="btn btn--primary btn--sm" disabled={listing.status === 'approved' && listing.decidedBy === 'admin'} onClick={() => setDecision('approve')}>
          <CheckCircle2 size={15} aria-hidden="true" /> Approve
        </button>
        <button type="button" className="btn btn--danger btn--sm" disabled={listing.status === 'rejected'} onClick={() => setDecision('reject')}>
          <Ban size={15} aria-hidden="true" /> Reject
        </button>
        <button type="button" className="btn btn--ghost btn--sm" disabled={listing.status === 'changes_requested'} onClick={() => setDecision('request-changes')}>
          <PencilLine size={15} aria-hidden="true" /> Request changes
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDecision('escalate')}>
          <ArrowUpRight size={15} aria-hidden="true" /> Escalate
        </button>
        {listing.reviewedBy && (
          <span className="mod-muted">
            Last decided by {listing.reviewedBy}, {when(listing.reviewedAt)}
          </span>
        )}
      </div>

      {listing.status === 'checking' && (
        <p className="mod-note">
          <Loader2 size={15} className="spin" aria-hidden="true" /> The AI provider is still checking this listing. You can decide now; the check is then dropped.
        </p>
      )}

      <div className="mod-review__grid">
        <section className="mod-card" aria-labelledby="mod-findings">
          <h4 id="mod-findings">Detected violations</h4>
          {held.length === 0 ? (
            <p className="mod-muted">No rule held this listing back{warnings.length ? '; see the warnings below.' : '.'}</p>
          ) : (
            <ul className="mod-hits">
              {held.map((h) => (
                <li key={h.ruleId + h.source} className={`is-${h.severity}`}>
                  <div className="mod-hits__head">
                    <strong>{h.name}</strong>
                    <code>{h.ruleId}</code>
                    <SeverityBadge severity={h.severity} />
                    <span className={`mod-chip is-${h.category}`}>{CATEGORY_LABELS[h.category]}</span>
                    {h.source !== 'rules' && (
                      <span className="mod-chip">
                        <Bot size={12} aria-hidden="true" /> {h.source === 'image_hash' ? 'Photo hash' : h.source === 'ai_image' ? 'AI · photo' : 'AI · text'}
                      </span>
                    )}
                  </div>
                  <p>{h.reason}</p>
                  {h.evidence && <p className="mod-evidence">{h.evidence}</p>}
                  <p className="mod-meta">
                    Confidence {pct(h.confidence, 0)} · {h.field ? `in the ${h.field}` : 'listing'} · rule says <em>{ACTION_LABELS[h.action]}</em>
                    {h.appliedAction !== h.action && (
                      <>
                        , applied <em>{ACTION_LABELS[h.appliedAction]}</em>
                      </>
                    )}
                  </p>
                  {h.contextNote && <p className="mod-context">Softened: {h.contextNote}.</p>}
                </li>
              ))}
            </ul>
          )}
          {warnings.length > 0 && (
            <details className="mod-warnings">
              <summary>
                {warnings.length} warning{warnings.length === 1 ? '' : 's'} (didn’t hold the listing)
              </summary>
              <ul>
                {warnings.map((h) => (
                  <li key={h.ruleId}>
                    <strong>{h.name}</strong> ({h.ruleId}): {h.reason} {h.contextNote && <em>— {h.contextNote}</em>}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <dl className="mod-dl">
            <Row label="Categories">
              <CategoryChips categories={listing.categories} />
            </Row>
            <Row label="AI provider">
              {listing.provider.name === 'rules' ? 'Not used (rules only)' : `${listing.provider.name}: ${listing.provider.state}`}
              {listing.provider.error && <span className="mod-bad"> · {listing.provider.error}</span>}
            </Row>
            <Row label="Checked">
              {when(listing.checkedAt)}
              {listing.processingMs != null && ` · ${listing.processingMs} ms`}
            </Row>
            {listing.feedback && <Row label="Feedback sent">{listing.feedback}</Row>}
          </dl>
          {listing.reasons.length > 0 && (
            <details className="mod-warnings">
              <summary>What the seller sees</summary>
              <ul>
                {listing.reasons.map((r) => (
                  <li key={r.message}>
                    {r.message} {r.policyReference && <small className="mod-muted">({r.policyReference})</small>}
                    {r.requirements && r.requirements.documentation.length > 0 && <small className="mod-muted"> Documents: {r.requirements.documentation.join(', ')}</small>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>

        <section className="mod-card" aria-labelledby="mod-product">
          <h4 id="mod-product">Product</h4>
          {p.images.length > 0 ? (
            <div className="mod-gallery">
              <img src={p.images[Math.min(photo, p.images.length - 1)]} alt={`Photo ${photo + 1} of ${p.title}`} />
              {p.images.length > 1 && (
                <div className="mod-gallery__thumbs">
                  {p.images.map((src, i) => (
                    <button key={src + i} type="button" className={i === photo ? 'is-active' : ''} onClick={() => setPhoto(i)} aria-label={`Show photo ${i + 1}`}>
                      <img src={src} alt="" loading="lazy" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="mod-muted">No photos.</p>
          )}
          <dl className="mod-dl">
            <Row label="Price">
              {formatPrice(p.price)}
              {p.oldPrice ? <span className="mod-muted"> (regular {formatPrice(p.oldPrice)})</span> : null}
            </Row>
            <Row label="Stock">{p.stock}</Row>
            <Row label="Product status">
              {p.status} · {p.visibility}
            </Row>
            {p.tags.length > 0 && <Row label="Tags">{p.tags.join(', ')}</Row>}
          </dl>
          {p.shortDescription && <p className="mod-text">{p.shortDescription}</p>}
          {p.highlights.length > 0 && (
            <ul className="mod-text">
              {p.highlights.map((h, i) => (
                <li key={i}>{h}</li>
              ))}
            </ul>
          )}
          {p.description && <div className="mod-text mod-text--long">{p.description}</div>}
        </section>

        <section className="mod-card" aria-labelledby="mod-seller">
          <h4 id="mod-seller">Seller</h4>
          {listing.seller ? (
            <dl className="mod-dl">
              <Row label="Shop">
                {listing.seller.shopSlug ? (
                  <Link to={`/store/${listing.seller.shopSlug}`} target="_blank" rel="noreferrer">
                    {listing.seller.shopName}
                  </Link>
                ) : (
                  listing.seller.shopName
                )}
              </Row>
              <Row label="Account">{listing.seller.name}</Row>
              <Row label="Shop status">{listing.seller.sellerStatus}</Row>
              <Row label="Joined">{when(listing.seller.joinedAt)}</Row>
              <Row label="Products">{listing.seller.products}</Row>
              <Row label="Rejected / awaiting changes">
                <span className={listing.seller.rejected ? 'mod-bad' : ''}>{listing.seller.rejected}</span>
              </Row>
              <Row label="In review now">{listing.seller.inReview}</Row>
            </dl>
          ) : (
            <p className="mod-muted">A ShopSphere product (no seller).</p>
          )}
        </section>

        <section className="mod-card" aria-labelledby="mod-history">
          <h4 id="mod-history">Moderation history</h4>
          {listing.history.length === 0 ? (
            <p className="mod-muted">
              <ShieldQuestion size={15} aria-hidden="true" /> No moderation events yet: this product was listed before moderation.
            </p>
          ) : (
            <ol className="mod-timeline">
              {listing.history.map((e) => (
                <li key={e.id}>
                  <div>
                    <strong>{AUDIT_LABELS[e.action]}</strong>
                    {e.newStatus && (
                      <>
                        {' '}
                        → <ModerationStatusBadge status={e.newStatus} />
                      </>
                    )}
                  </div>
                  <small className="mod-muted">
                    {when(e.at)} · {e.actorRole === 'system' ? 'System' : e.actorName || (e.actorRole === 'seller' ? 'Seller' : 'Admin')}
                    {e.ruleIds.length > 0 && ` · ${e.ruleIds.join(', ')}`}
                  </small>
                  {e.reason && <p>{e.reason}</p>}
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      {decision && <DecisionDialog decision={decision} busy={busy} error={decisionError} onSubmit={(r) => void submit(r)} onCancel={() => { setDecision(null); setDecisionError(''); }} />}
    </div>
  );
}
