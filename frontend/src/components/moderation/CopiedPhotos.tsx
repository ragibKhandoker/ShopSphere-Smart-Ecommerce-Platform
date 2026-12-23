import type { CopiedPhotoDecision, CopiedPhotoDetailResponse, CopiedPhotoListResponse, CopiedPhotoMatch, CopiedPhotoQuery, PhotoMatchLevel, PhotoMatchMethod, PhotoMatchRelation, PhotoMatchStatus } from '@shopsphere/shared';
import { AlertCircle, ArrowLeft, Ban, CheckCircle2, Eye, Flag, ImageOff, Images, Loader2, ShieldCheck, ShieldQuestion, X, XCircle } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { moderationApi } from '../../api/moderationApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import Pager from '../common/Pager.tsx';
import { STATUS_LABELS, when } from './moderationUi.tsx';

// Admin > Listing moderation > Copied photos (docs/COPIED_PHOTOS.md): listing photos that look like a photo of another
// listing, found by image hashes. A match is a lead, not an accusation: manufacturers' photos are shared on purpose,
// so a moderator decides. Nothing here is shown to sellers.

export const LEVEL_LABELS: Record<PhotoMatchLevel, string> = { exact: 'Exact copy', high: 'Very similar', potential: 'Possibly similar' };
export const METHOD_LABELS: Record<PhotoMatchMethod, string> = { sha256: 'Same file (SHA-256)', phash: 'Perceptual hash', dhash: 'Difference hash', crop: 'Cropped region' };
export const RELATION_LABELS: Record<PhotoMatchRelation, string> = { own: 'Same seller', other_seller: 'Another seller', store: 'ShopSphere product' };
export const MATCH_STATUS_LABELS: Record<PhotoMatchStatus, string> = {
  open: 'Not reviewed',
  authorized: 'Approved as shared',
  false_positive: 'False positive',
  flagged: 'Flagged',
  confirmed: 'Copy confirmed',
};

const STATUS_FILTERS: ('open' | 'flagged' | 'confirmed' | 'authorized' | 'false_positive' | 'all')[] = ['open', 'flagged', 'confirmed', 'authorized', 'false_positive', 'all'];

const statusIcon = (s: PhotoMatchStatus) => ({ open: ShieldQuestion, authorized: ShieldCheck, false_positive: XCircle, flagged: Flag, confirmed: Ban })[s];

export function MatchStatusBadge({ status }: { status: PhotoMatchStatus }) {
  const Icon = statusIcon(status);
  return (
    <span className={`mod-status photo-status is-${status}`}>
      <Icon size={13} aria-hidden="true" /> {MATCH_STATUS_LABELS[status]}
    </span>
  );
}

export function LevelBadge({ level }: { level: PhotoMatchLevel }) {
  return <span className={`photo-level is-${level}`}>{LEVEL_LABELS[level]}</span>;
}

/** Distances in bits; an exact copy is 0. */
const distanceText = (m: Pick<CopiedPhotoMatch, 'phashDistance' | 'dhashDistance'>) =>
  m.phashDistance === null && m.dhashDistance === null ? '—' : `p ${m.phashDistance ?? '—'} · d ${m.dhashDistance ?? '—'}`;

function Thumb({ src, size = 52 }: { src: string; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (!src || broken)
    return (
      <span className="photo-thumb photo-thumb--none" style={{ width: size, height: size }} aria-hidden="true">
        <ImageOff size={16} />
      </span>
    );
  return <img className="photo-thumb" src={src} alt="" width={size} height={size} loading="lazy" onError={() => setBroken(true)} />;
}

// ---------- The list ----------

function MatchList({ onOpen, version }: { onOpen: (id: string) => void; version: number }) {
  const [status, setStatus] = useState<(typeof STATUS_FILTERS)[number]>('open');
  const [level, setLevel] = useState<PhotoMatchLevel | ''>('');
  const [relation, setRelation] = useState<PhotoMatchRelation | ''>('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CopiedPhotoListResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const query: CopiedPhotoQuery = { status, level: level || undefined, relation: relation || undefined, page, limit: 20 };
    moderationApi
      .copiedPhotos(query, controller.signal)
      .then(setData)
      .catch((err) => {
        if (!controller.signal.aborted) setError(readApiError(err).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [status, level, relation, page, version, retry]);

  const filtered = Boolean(level || relation);

  return (
    <section className="photo-list" aria-labelledby="photo-list-title">
      <div className="mod-section-head">
        <h3 id="photo-list-title">Copied image detection</h3>
        <div className="photo-selects">
          <label>
            <span className="sr-only">Similarity</span>
            <select
              value={level}
              onChange={(e) => {
                setLevel(e.target.value as PhotoMatchLevel | '');
                setPage(1);
              }}
            >
              <option value="">Any similarity</option>
              {(Object.keys(LEVEL_LABELS) as PhotoMatchLevel[]).map((l) => (
                <option key={l} value={l}>
                  {LEVEL_LABELS[l]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="sr-only">Whose photo</span>
            <select
              value={relation}
              onChange={(e) => {
                setRelation(e.target.value as PhotoMatchRelation | '');
                setPage(1);
              }}
            >
              <option value="">Any owner</option>
              {(Object.keys(RELATION_LABELS) as PhotoMatchRelation[]).map((r) => (
                <option key={r} value={r}>
                  {RELATION_LABELS[r]}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      <p className="mod-note">
        <ShieldQuestion size={16} aria-hidden="true" />A match means two photos look alike by their image hashes. Manufacturers’ photos are often shared legitimately; decide before acting.
      </p>
      <div className="admin-filters mod-filters" role="tablist" aria-label="Filter matches">
        {STATUS_FILTERS.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={status === s}
            className={status === s ? 'is-active' : ''}
            onClick={() => {
              setStatus(s);
              setPage(1);
            }}
          >
            {s === 'all' ? 'All' : MATCH_STATUS_LABELS[s]}
            {data && <span className="mod-count">{data.counts[s]}</span>}
          </button>
        ))}
      </div>

      {error ? (
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <div className="sa-skeleton sa-skeleton--table" aria-hidden="true" />
      ) : data.matches.length === 0 ? (
        <div className="mod-empty">
          <Images size={28} aria-hidden="true" />
          <strong>{status === 'open' && !filtered ? 'No photo matches to review' : 'No matches here'}</strong>
          <p>{status === 'open' && !filtered ? 'When a listing’s photo looks like another listing’s, it appears here.' : 'Try another filter.'}</p>
        </div>
      ) : (
        <>
          <div className={`aia-scroll ${loading ? 'is-loading' : ''}`}>
            <table className="aia-table mod-table photo-table">
              <thead>
                <tr>
                  <th scope="col">Photos</th>
                  <th scope="col">Listing</th>
                  <th scope="col">Matches</th>
                  <th scope="col">Similarity</th>
                  <th scope="col">Distance</th>
                  <th scope="col">Status</th>
                  <th scope="col">Detected</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.matches.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <span className="photo-pair" aria-label="The listing's photo and the photo it matches">
                        <Thumb src={m.listing.imageUrl} size={44} />
                        <Thumb src={m.matched.imageUrl} size={44} />
                      </span>
                    </td>
                    <th scope="row">
                      <span className="mod-listing__title" title={m.listing.productTitle}>
                        {m.listing.productTitle || 'Deleted product'}
                      </span>
                      <small className="mod-sub">{m.listing.sellerName}</small>
                    </th>
                    <td>
                      <span className="mod-listing__title" title={m.matched.productTitle}>
                        {m.matched.productTitle || 'Deleted product'}
                      </span>
                      <small className="mod-sub">
                        {RELATION_LABELS[m.relation]} · {m.matched.sellerName}
                      </small>
                    </td>
                    <td>
                      <LevelBadge level={m.level} />
                      <small className="mod-sub">
                        {m.similarityScore}% · {METHOD_LABELS[m.method]}
                      </small>
                    </td>
                    <td className="mod-nowrap">{distanceText(m)}</td>
                    <td>
                      <MatchStatusBadge status={m.status} />
                    </td>
                    <td className="mod-nowrap">{when(m.detectedAt)}</td>
                    <td>
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => onOpen(m.id)}>
                        <Eye size={14} aria-hidden="true" /> Review
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.pages > 1 && <Pager page={data.page} pages={data.pages} disabled={loading} onPage={setPage} />}
        </>
      )}
    </section>
  );
}

// ---------- One match ----------

const DECISIONS: Record<CopiedPhotoDecision, { title: string; label: string; hint: string; needsReason: boolean; clears: boolean; tone: 'primary' | 'danger' | 'ghost' }> = {
  approve: { title: 'Approve as a shared photo', label: 'Approve', hint: 'For example the manufacturer’s official photo, or the seller is authorized to use it. Internal note.', needsReason: false, clears: true, tone: 'primary' },
  'false-positive': { title: 'Mark as false positive', label: 'False positive', hint: 'The photos are not the same picture. Internal note.', needsReason: false, clears: true, tone: 'ghost' },
  flag: { title: 'Flag for follow-up', label: 'Flag', hint: 'Suspicious but not decided. The listing stays as it is. Internal note.', needsReason: false, clears: false, tone: 'ghost' },
  whitelist: {
    title: 'Whitelist this photo',
    label: 'Whitelist',
    hint: 'This exact file will never be reported again, for any listing (e.g. a brand’s stock photo). Internal note.',
    needsReason: false,
    clears: true,
    tone: 'ghost',
  },
  reject: { title: 'Reject the listing for a copied photo', label: 'Reject listing', hint: 'Why. The seller reads this; don’t name the other seller or their listing.', needsReason: true, clears: false, tone: 'danger' },
};

function PhotoDecisionDialog({ decision, otherFindings, busy, error, onSubmit, onCancel }: { decision: CopiedPhotoDecision; otherFindings: number; busy: boolean; error: string; onSubmit: (reason: string, approveListing: boolean) => void; onCancel: () => void }) {
  const d = DECISIONS[decision];
  const [reason, setReason] = useState('');
  const [approveListing, setApproveListing] = useState(true);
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
    if (!tooShort) onSubmit(reason.trim(), approveListing);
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
        {d.clears && (
          <label className="mod-check">
            <input type="checkbox" checked={approveListing} onChange={(e) => setApproveListing(e.target.checked)} />
            Also approve the listing if nothing else holds it
          </label>
        )}
        {d.clears && approveListing && otherFindings > 0 && (
          <p className="mod-note">
            <AlertCircle size={16} aria-hidden="true" />
            The listing has {otherFindings} other finding{otherFindings === 1 ? '' : 's'}; it stays in the review queue until those are decided.
          </p>
        )}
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

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="mod-dl__row">
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

function Side({ title, side, extra }: { title: string; side: CopiedPhotoMatch['listing']; extra?: ReactNode }) {
  return (
    <figure className="photo-side">
      <figcaption>{title}</figcaption>
      <div className="photo-side__img">
        {side.imageUrl ? (
          <a href={side.imageUrl} target="_blank" rel="noreferrer noopener" title="Open the full-size photo">
            <Thumb src={side.imageUrl} size={320} />
          </a>
        ) : (
          <Thumb src="" size={320} />
        )}
      </div>
      <dl className="mod-dl">
        <Row label="Product">
          {side.deleted || !side.productId ? (
            <span className="mod-muted">Deleted product</span>
          ) : (
            <Link to={`/product/${side.productId}`} target="_blank" rel="noreferrer">
              {side.productTitle}
            </Link>
          )}
        </Row>
        <Row label="Seller">{side.sellerName}</Row>
        {extra}
      </dl>
    </figure>
  );
}

function MatchDetail({ matchId, onBack, onChanged, onOpenListing }: { matchId: string; onBack: () => void; onChanged: () => void; onOpenListing: (productId: string) => void }) {
  const { notify } = useShop();
  const [data, setData] = useState<CopiedPhotoDetailResponse | null>(null);
  const [error, setError] = useState('');
  const [decision, setDecision] = useState<CopiedPhotoDecision | null>(null);
  const [busy, setBusy] = useState(false);
  const [decisionError, setDecisionError] = useState('');
  const [current, setCurrent] = useState(matchId);

  const load = useCallback(
    (signal?: AbortSignal) =>
      moderationApi
        .copiedPhoto(current, signal)
        .then((res) => {
          setData(res);
          setError('');
        })
        .catch((err) => {
          if (!signal?.aborted) setError(readApiError(err).message);
        }),
    [current],
  );

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const submit = async (reason: string, approveListing: boolean) => {
    if (!decision) return;
    setBusy(true);
    setDecisionError('');
    try {
      const res = await moderationApi.decidePhoto(current, decision, { ...(reason && { reason }), approveListing });
      notify(res.message, { title: MATCH_STATUS_LABELS[res.match.status] });
      setDecision(null);
      onChanged();
      await load();
    } catch (err) {
      setDecisionError(readApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const m = data?.match;
  return (
    <section className="mod-review photo-detail" aria-labelledby="photo-detail-title">
      <div className="mod-review__top">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden="true" /> All matches
        </button>
        {m?.listing.productId && !m.listing.deleted && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => onOpenListing(m.listing.productId!)}>
            <Eye size={15} aria-hidden="true" /> Open listing review
          </button>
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
      ) : !m || !data ? (
        <div className="sa-skeleton sa-skeleton--table" aria-hidden="true" />
      ) : (
        <>
          <div className="mod-review__head">
            <div>
              <h3 id="photo-detail-title">{LEVEL_LABELS[m.level]} photo</h3>
              <p className="mod-muted">
                {RELATION_LABELS[m.relation]} · detected {when(m.detectedAt)}
              </p>
            </div>
            <div className="mod-review__state">
              <MatchStatusBadge status={m.status} />
              {m.listingStatus && <span className="mod-chip">Listing: {STATUS_LABELS[m.listingStatus as keyof typeof STATUS_LABELS] ?? m.listingStatus}</span>}
            </div>
          </div>

          <div className="photo-compare">
            <Side title="This listing’s photo" side={m.listing} />
            <div className="photo-compare__score" aria-label={`Similarity ${m.similarityScore} percent`}>
              <strong>{m.similarityScore}%</strong>
              <span>similar</span>
              <LevelBadge level={m.level} />
            </div>
            <Side title="Existing photo" side={m.matched} />
          </div>

          <div className="mod-review__grid">
            <div className="mod-card">
              <h4>How it was found</h4>
              <dl className="mod-dl">
                <Row label="Method">{METHOD_LABELS[m.method]}</Row>
                <Row label="Signals">{m.matchedBy.map((x) => METHOD_LABELS[x]).join(', ')}</Row>
                <Row label="Similarity score">{m.similarityScore} / 100</Row>
                <Row label="pHash distance">{m.phashDistance === null ? '—' : `${m.phashDistance} bits`}</Row>
                <Row label="dHash distance">{m.dhashDistance === null ? '—' : `${m.dhashDistance} bits`}</Row>
                <Row label="Detected">{when(m.detectedAt)}</Row>
                {m.reviewedAt && <Row label="Reviewed">{when(m.reviewedAt)}</Row>}
                {m.note && <Row label="Note">{m.note}</Row>}
              </dl>
              <p className="mod-muted photo-help">
                Distances count the bits that differ between 64-bit hashes: 0 is identical, up to 5 very similar, 6–10 possibly similar. An exact match is the same file.
              </p>
            </div>
            <div className="mod-card">
              <h4>Other matches of this listing</h4>
              {data.others.length === 0 ? (
                <p className="mod-muted">None.</p>
              ) : (
                <ul className="photo-others">
                  {data.others.map((o) => (
                    <li key={o.id}>
                      <Thumb src={o.matched.imageUrl} size={40} />
                      <span>
                        <button type="button" className="mod-link" onClick={() => setCurrent(o.id)}>
                          {o.matched.productTitle || 'Deleted product'}
                        </button>
                        <small className="mod-sub">
                          {LEVEL_LABELS[o.level]} · {o.similarityScore}% · {MATCH_STATUS_LABELS[o.status]}
                        </small>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {data.otherFindings > 0 && (
                <p className="mod-note">
                  <AlertCircle size={16} aria-hidden="true" />
                  The listing has {data.otherFindings} other moderation finding{data.otherFindings === 1 ? '' : 's'}.
                </p>
              )}
            </div>
          </div>

          <div className="mod-actions" role="group" aria-label="Decisions">
            <button type="button" className="btn btn--primary btn--sm" onClick={() => setDecision('approve')} disabled={busy}>
              <CheckCircle2 size={15} aria-hidden="true" /> Approve
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDecision('false-positive')} disabled={busy}>
              <XCircle size={15} aria-hidden="true" /> False positive
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDecision('flag')} disabled={busy}>
              <Flag size={15} aria-hidden="true" /> Flag
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setDecision('whitelist')} disabled={busy}>
              <ShieldCheck size={15} aria-hidden="true" /> Whitelist photo
            </button>
            <button type="button" className="btn btn--danger btn--sm" onClick={() => setDecision('reject')} disabled={busy || !m.listing.productId || m.listing.deleted}>
              <Ban size={15} aria-hidden="true" /> Reject listing
            </button>
          </div>
        </>
      )}

      {decision && data && (
        <PhotoDecisionDialog
          decision={decision}
          otherFindings={data.otherFindings}
          busy={busy}
          error={decisionError}
          onSubmit={submit}
          onCancel={() => {
            setDecision(null);
            setDecisionError('');
          }}
        />
      )}
    </section>
  );
}

export default function CopiedPhotos({ version, onChanged, onOpenListing }: { version: number; onChanged: () => void; onOpenListing: (productId: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return open ? (
    <MatchDetail key={open} matchId={open} onBack={() => setOpen(null)} onChanged={onChanged} onOpenListing={onOpenListing} />
  ) : (
    <MatchList onOpen={setOpen} version={version} />
  );
}
