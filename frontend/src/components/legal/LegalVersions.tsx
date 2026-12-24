import type { AdminLegalPage, LegalPageVersionResponse, LegalPageVersionSummary } from '@shopsphere/shared';
import { AlertCircle, ChevronDown, Loader2, RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { adminLegalApi } from '../../api/legalApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { sectionsOf } from '../../utils/legal.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import AccountPanel from '../account/AccountPanel.tsx';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import LegalContent from './LegalContent.tsx';

interface Props {
  pageId: string;
  /** The version on the site; 0: none. */
  current: number;
  /** The editor has text that restoring would replace. */
  unsaved: boolean;
  onRestored: (page: AdminLegalPage) => void;
}

/** Every version that was public: when, by whom, how many accepted it, and its text (docs/LEGAL_PAGES.md). */
export default function LegalVersions({ pageId, current, unsaved, onRestored }: Props) {
  const { notify } = useShop();
  const [versions, setVersions] = useState<LegalPageVersionSummary[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [texts, setTexts] = useState<Record<number, LegalPageVersionResponse['version']>>({});
  const [restoring, setRestoring] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      setVersions((await adminLegalApi.versions(pageId)).versions);
    } catch (err) {
      setError(readApiError(err).message);
    }
  }, [pageId]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (version: number) => {
    if (open === version) return setOpen(null);
    setOpen(version);
    if (texts[version]) return;
    try {
      const res = await adminLegalApi.version(pageId, version);
      setTexts((t) => ({ ...t, [version]: res.version }));
    } catch (err) {
      setOpen(null);
      notify(readApiError(err).message, { variant: 'error' });
    }
  };

  const restore = async () => {
    if (restoring === null) return;
    setBusy(true);
    try {
      onRestored((await adminLegalApi.restore(pageId, restoring)).page);
      notify(`Version ${restoring} is in the draft now. Publish it to put it on the site.`, { variant: 'success' });
      setRestoring(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AccountPanel title="Version history" description="Every version that was on the site. They can’t be changed.">
      {error ? (
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={load}>
            Try again
          </button>
        </div>
      ) : !versions ? (
        <div className="hlp-admin-skeleton" aria-busy="true">
          <span />
          <span />
        </div>
      ) : (
        <ol className="lgl-versions">
          {versions.map((v) => (
            <li key={v.version}>
              <div className="lgl-versions__row">
                <button type="button" onClick={() => toggle(v.version)} aria-expanded={open === v.version}>
                  <ChevronDown size={16} aria-hidden="true" />
                  <span>
                    <b>Version {v.version}</b> {v.version === current && <span className="hlp-status hlp-status--published">On the site</span>}
                    <small>
                      {formatDateTime(v.publishedAt)}
                      {v.publishedBy && ` by ${v.publishedBy.name}`}
                      {v.acceptances > 0 && ` · accepted by ${v.acceptances.toLocaleString('en-US')} ${v.acceptances === 1 ? 'account' : 'accounts'}`}
                      {v.requiresAcceptance && v.version > 1 && ' · asked everybody again'}
                    </small>
                    {v.changeNote && <small>{v.changeNote}</small>}
                  </span>
                </button>
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setRestoring(v.version)}>
                  <RotateCcw size={14} aria-hidden="true" /> Use as draft
                </button>
              </div>
              {open === v.version &&
                (texts[v.version] ? (
                  <div className="hlp-preview lgl-preview">
                    <h1>{texts[v.version].title}</h1>
                    {texts[v.version].description && <p className="hlp-muted">{texts[v.version].description}</p>}
                    <LegalContent sections={sectionsOf(texts[v.version].content).map((s) => ({ ...s, id: s.id && `v${v.version}-${s.id}` }))} />
                  </div>
                ) : (
                  <p className="hlp-muted lgl-versions__loading">
                    <Loader2 size={16} className="spin" aria-hidden="true" /> Loading the text…
                  </p>
                ))}
            </li>
          ))}
        </ol>
      )}
      <ConfirmDialog
        open={restoring !== null}
        title={`Use version ${restoring ?? ''} as the draft?`}
        message={`Its text replaces the current draft${unsaved ? ', with the changes you haven’t saved' : ''}. The site doesn’t change until you publish.`}
        confirmLabel="Replace the draft"
        tone="primary"
        busy={busy}
        onConfirm={restore}
        onCancel={() => setRestoring(null)}
      />
    </AccountPanel>
  );
}
