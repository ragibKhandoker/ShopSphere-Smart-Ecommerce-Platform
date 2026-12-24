import type { AdminLegalPage, LegalPageToken, PreviewLegalPageResponse } from '@shopsphere/shared';
import { AlertCircle, AlertTriangle, ArrowLeft, Eye, ExternalLink, Loader2, Pencil, Save, Send } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { adminLegalApi } from '../../api/legalApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import LegalContent from '../../components/legal/LegalContent.tsx';
import LegalVersions from '../../components/legal/LegalVersions.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { PAGE_STATUS_LABELS, plainQuote, sectionsOf } from '../../utils/legal.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

const CONTENT_MAX = 60_000;

interface Form {
  slug: string;
  title: string;
  description: string;
  content: string;
  seoTitle: string;
  seoDescription: string;
}
const EMPTY: Form = { slug: '', title: '', description: '', content: '', seoTitle: '', seoDescription: '' };
const TEXTS = ['title', 'description', 'content', 'seoTitle', 'seoDescription'] as const;

const formOf = ({ slug, title, description, content, seoTitle, seoDescription }: AdminLegalPage): Form => ({ slug, title, description, content, seoTitle, seoDescription });

// /admin/legal-pages/new and /admin/legal-pages/:id (docs/LEGAL_PAGES.md). Saving changes the draft; visitors see it once
// it is published, as a new version. Plain text: "## " headings, lists, **bold**, [links](/path) and {{placeholders}}.
export default function AdminLegalPageEditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { notify } = useShop();
  const [page, setPage] = useState<AdminLegalPage | null>(null);
  const [tokens, setTokens] = useState<LegalPageToken[]>([]);
  const [form, setForm] = useState<Form>(EMPTY);
  const [loadError, setLoadError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<'save' | 'publish' | null>(null);
  const [preview, setPreview] = useState<PreviewLegalPageResponse['preview'] | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [reviewed, setReviewed] = useState(false);
  const [changeNote, setChangeNote] = useState('');
  const [askAgain, setAskAgain] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);

  const show = useCallback((next: AdminLegalPage) => {
    setPage(next);
    setForm(formOf(next));
    setErrors({});
    setPreview(null);
  }, []);

  useEffect(() => {
    document.title = `${id ? 'Edit' : 'New'} legal page | ShopSphere Admin`;
    let alive = true;
    setLoadError('');
    setPage(null);
    setForm(EMPTY);
    Promise.all([id ? adminLegalApi.get(id) : null, adminLegalApi.list()])
      .then(([found, list]) => {
        if (!alive) return;
        setTokens(list.tokens);
        if (found) show(found.page);
      })
      .catch((err) => alive && setLoadError(readApiError(err).message));
    return () => {
      alive = false;
    };
  }, [id, show]);

  const dirty = page ? TEXTS.some((k) => form[k] !== page[k]) : TEXTS.some((k) => form[k] !== '');

  // Closing the tab with unsaved text asks first.
  useEffect(() => {
    if (!dirty) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [dirty]);

  const previewSections = useMemo(() => (preview ? sectionsOf(preview.content) : []), [preview]);

  const set = (key: keyof Form, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: '' }));
  };

  const failed = (err: unknown) => {
    const { message, fields } = readApiError(err);
    setErrors(fields as Record<string, string>);
    notify(message, { variant: 'error' });
  };

  const openPreview = async () => {
    setPreviewing(true);
    try {
      setPreview((await adminLegalApi.preview({ title: form.title, description: form.description, content: form.content })).preview);
    } catch (err) {
      failed(err);
    } finally {
      setPreviewing(false);
    }
  };

  const insert = (token: string) => {
    const box = text.current;
    const at = box ? [box.selectionStart, box.selectionEnd] : [form.content.length, form.content.length];
    const piece = `{{${token}}}`;
    set('content', form.content.slice(0, at[0]) + piece + form.content.slice(at[1]));
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(at[0] + piece.length, at[0] + piece.length);
    });
  };

  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy('save');
    try {
      const { slug, ...texts } = form;
      if (!page) {
        const created = await adminLegalApi.create({ ...texts, slug });
        notify(`“${created.page.title}” saved as a draft`, { variant: 'success' });
        navigate(`/admin/legal-pages/${created.page.id}`, { replace: true });
        return;
      }
      show((await adminLegalApi.update(page.id, { ...texts, revision: page.revision })).page);
      notify('Draft saved. Visitors see it once you publish it.', { variant: 'success' });
    } catch (err) {
      failed(err);
    } finally {
      setBusy(null);
    }
  };

  const openPublish = () => {
    setReviewed(false);
    setChangeNote('');
    setAskAgain(false);
    setPublishing(true);
  };

  const publish = async () => {
    if (!page) return;
    setBusy('publish');
    try {
      const res = await adminLegalApi.publish(page.id, { revision: page.revision, reviewed: true, changeNote, requiresAcceptance: askAgain });
      show(res.page);
      setPublishing(false);
      notify(`Published as version ${res.page.version}`, { variant: 'success' });
    } catch (err) {
      setPublishing(false);
      failed(err);
    } finally {
      setBusy(null);
    }
  };

  const back = (
    <Link to="/admin/legal-pages" className="btn btn--ghost btn--sm">
      <ArrowLeft size={16} aria-hidden="true" /> All pages
    </Link>
  );

  if (loadError || (id && !page)) {
    return (
      <AccountPanel title="Legal page" action={back}>
        {loadError ? (
          <div className="hlp-admin-error" role="alert">
            <AlertCircle size={18} aria-hidden="true" />
            <span>{loadError}</span>
          </div>
        ) : (
          <div className="hlp-admin-skeleton" aria-busy="true">
            <span />
            <span />
            <span />
          </div>
        )}
      </AccountPanel>
    );
  }

  const field = (key: 'title' | 'description' | 'seoTitle' | 'seoDescription', label: string, max: number, hint?: string) => (
    <label className="hlp-field hlp-field--wide">
      <span>{label}</span>
      <input value={form[key]} onChange={(e) => set(key, e.target.value)} maxLength={max} aria-invalid={Boolean(errors[key])} />
      {errors[key] ? <small className="hlp-field__error">{errors[key]}</small> : hint && <small>{hint}</small>}
    </label>
  );

  const missing = page?.missing ?? [];
  const canPublish = page !== null && !dirty && (page.status !== 'published' || page.hasDraftChanges || page.factsChanged);

  return (
    <>
      <AccountPanel
        title={page ? 'Edit legal page' : 'New legal page'}
        description={page ? `${PAGE_STATUS_LABELS[page.status]}${page.version ? `, version ${page.version}` : ''}. ${page.publishedAt ? `Last published ${formatDateTime(page.publishedAt)}.` : 'Never published: only admins can see it.'}` : 'Saved as a draft until you publish it.'}
        action={back}
      >
        <form className="hlp-form" onSubmit={save} noValidate>
          {page?.factsChanged && (
            <div className="lgl-note lgl-note--warning">
              <AlertTriangle size={20} aria-hidden="true" />
              <p>Something the published text quotes has changed since, such as a fee, the return window or a business detail. Check the preview and publish a new version.</p>
            </div>
          )}
          {missing.length > 0 && (
            <div className="lgl-note lgl-note--warning">
              <AlertTriangle size={20} aria-hidden="true" />
              <div>
                <p>
                  <strong>To confirm before you publish.</strong> Until then the page says:
                </p>
                <ul>
                  {missing.map((m) => (
                    <li key={m.token}>
                      <b>{m.label}:</b> {plainQuote(m.fallback)}
                    </li>
                  ))}
                </ul>
                <Link to="/admin/legal-pages?tab=business">Fill in the business details</Link>
              </div>
            </div>
          )}

          <div className="hlp-form__grid">
            {field('title', 'Title', 120)}
            {!page?.system && (
              <label className="hlp-field hlp-field--wide">
                <span>Web address</span>
                <div className="hlp-field__prefix">
                  <span>/legal/</span>
                  <input value={form.slug} onChange={(e) => set('slug', e.target.value.toLowerCase())} placeholder="made from the title" maxLength={80} disabled={page !== null} aria-invalid={Boolean(errors.slug)} />
                </div>
                {errors.slug ? <small className="hlp-field__error">{errors.slug}</small> : <small>It can’t be changed later, so that links keep working.</small>}
              </label>
            )}
            {field('description', 'Short description', 300, 'Shown under the title.')}
          </div>

          <div className="hlp-field hlp-field--wide">
            <div className="hlp-content-head">
              <span id="legal-content-label">Content</span>
              <div className="hlp-tabs hlp-tabs--small" role="tablist" aria-label="Content view">
                <button type="button" role="tab" aria-selected={!preview} className={!preview ? 'is-active' : ''} onClick={() => setPreview(null)}>
                  <Pencil size={14} aria-hidden="true" /> Write
                </button>
                <button type="button" role="tab" aria-selected={Boolean(preview)} className={preview ? 'is-active' : ''} onClick={openPreview} disabled={previewing}>
                  {previewing ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Eye size={14} aria-hidden="true" />} Preview
                </button>
              </div>
            </div>
            {preview ? (
              <div className="hlp-preview lgl-preview">
                <h1>{preview.title}</h1>
                {preview.description && <p className="hlp-muted">{preview.description}</p>}
                <LegalContent sections={previewSections} />
              </div>
            ) : (
              <>
                <textarea ref={text} aria-labelledby="legal-content-label" value={form.content} onChange={(e) => set('content', e.target.value)} rows={24} maxLength={CONTENT_MAX} aria-invalid={Boolean(errors.content)} placeholder={'## First section\n\nWrite in plain text. Leave a blank line between paragraphs.\n\n- Start a line with "- " for a list\n- **bold** and [links](/contact) work too'} />
                <small>
                  {form.content.length.toLocaleString('en-US')} / {CONTENT_MAX.toLocaleString('en-US')} characters. “## ” starts a section and “### ” a heading in it. HTML is removed.
                </small>
                {errors.content && <small className="hlp-field__error">{errors.content}</small>}
                <details className="lgl-tokens">
                  <summary>Facts you can insert ({tokens.length})</summary>
                  <p>Use these instead of typing numbers, so that every policy says the same as the shop does. They are filled in when you publish.</p>
                  <ul>
                    {tokens.map((t) => (
                      <li key={t.token}>
                        <button type="button" className="btn btn--ghost btn--sm" onClick={() => insert(t.token)}>
                          {`{{${t.token}}}`}
                        </button>
                        <span>
                          <b>{t.label}</b>
                          {t.missing && <em className="lgl-empty">to confirm</em>}
                          <small>{t.value.length > 160 ? `${t.value.slice(0, 160)}…` : t.value}</small>
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              </>
            )}
          </div>

          <fieldset className="lgl-group">
            <legend>Search engines</legend>
            <div className="hlp-form__grid">
              {field('seoTitle', 'Search title', 70, 'Empty: the page’s title.')}
              {field('seoDescription', 'Search description', 170, 'Empty: the short description.')}
            </div>
          </fieldset>

          <div className="hlp-form__actions">
            {dirty && page && <span className="hlp-muted lgl-saved">Unsaved changes. Save the draft before you publish.</span>}
            {page?.status === 'published' && (
              <a href={page.path} target="_blank" rel="noreferrer" className="btn btn--ghost">
                <ExternalLink size={16} aria-hidden="true" /> View
              </a>
            )}
            <button type="submit" className="btn btn--ghost" disabled={busy !== null || !dirty}>
              {busy === 'save' ? <Loader2 className="spin" size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />} Save draft
            </button>
            {page && (
              <button type="button" className="btn btn--primary" disabled={busy !== null || !canPublish} onClick={openPublish}>
                <Send size={16} aria-hidden="true" /> Publish…
              </button>
            )}
          </div>
        </form>
      </AccountPanel>

      {page && page.version > 0 && <LegalVersions key={page.version} pageId={page.id} current={page.status === 'published' ? page.version : 0} unsaved={dirty} onRestored={show} />}

      <ConfirmDialog
        open={publishing}
        title={`Publish version ${(page?.version ?? 0) + 1}?`}
        message={`Everybody can read it at ${page?.path ?? ''} straight away. The version before stays in the history.`}
        confirmLabel="Publish"
        tone="primary"
        busy={busy === 'publish'}
        confirmDisabled={!reviewed}
        onConfirm={publish}
        onCancel={() => setPublishing(false)}
      >
        <div className="lgl-publish">
          {missing.length > 0 && (
            <p className="lgl-publish__warning">
              <AlertTriangle size={16} aria-hidden="true" /> Not confirmed: {missing.map((m) => m.label.toLowerCase()).join('; ')}. The page uses neutral wording for these.
            </p>
          )}
          <label className="hlp-field">
            <span>What changed? (optional)</span>
            <input value={changeNote} onChange={(e) => setChangeNote(e.target.value)} maxLength={300} placeholder="e.g. Longer return window" />
          </label>
          {page?.acceptedBy && page.version > 0 && (
            <label className="lgl-check">
              <input type="checkbox" checked={askAgain} onChange={(e) => setAskAgain(e.target.checked)} />
              <span>
                <b>Important change:</b> ask {page.acceptedBy === 'sellers' ? 'sellers' : 'customers and sellers'} who accepted an earlier version to accept this one. Leave it off for small corrections.
              </span>
            </label>
          )}
          <label className="lgl-check">
            <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} />
            <span>I have read this page, and it is correct for our business.</span>
          </label>
        </div>
      </ConfirmDialog>
    </>
  );
}
