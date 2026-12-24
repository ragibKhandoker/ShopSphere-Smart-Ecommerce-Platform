import type { HelpArticleCategory, SaveHelpArticleRequest } from '@shopsphere/shared';
import { AlertCircle, ArrowLeft, Eye, Loader2, Pencil } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { adminHelpApi } from '../../api/helpApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import RichText from '../../components/assistant/RichText.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { HELP_CATEGORIES, HELP_CATEGORY_LABELS } from '../../utils/help.ts';

interface Form {
  title: string;
  slug: string;
  category: HelpArticleCategory;
  tags: string;
  content: string;
}

const EMPTY: Form = { title: '', slug: '', category: 'general', tags: '', content: '' };
const CONTENT_MAX = 20_000;

const validate = (f: Form) => {
  const errors: Record<string, string> = {};
  if (f.title.trim().length < 3) errors.title = 'Write a title of at least 3 characters';
  if (f.slug && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(f.slug)) errors.slug = 'Only lowercase letters, numbers and single hyphens';
  if (f.content.trim().length < 20) errors.content = 'Write at least 20 characters';
  if (f.content.length > CONTENT_MAX) errors.content = `At most ${CONTENT_MAX.toLocaleString('en-US')} characters`;
  if (f.tags.split(',').filter((t) => t.trim()).length > 12) errors.tags = 'At most 12 tags';
  return errors;
};

// /admin/help-articles/new and /admin/help-articles/:id/edit (docs/AI_TOOL_BASED_ANSWERS.md). Plain text with a
// preview: blank lines between paragraphs, "- " for lists, **bold**, [links](/path).
export default function AdminHelpArticleFormPage() {
  const { id } = useParams();
  const editing = Boolean(id);
  const navigate = useNavigate();
  const { notify } = useShop();
  const [form, setForm] = useState<Form>(EMPTY);
  const [status, setStatus] = useState<'draft' | 'published'>('draft');
  const [loading, setLoading] = useState(editing);
  const [loadError, setLoadError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<'draft' | 'published' | null>(null);
  const [preview, setPreview] = useState(false);

  useEffect(() => {
    document.title = `${editing ? 'Edit' : 'New'} help article | ShopSphere Admin`;
    if (!id) return;
    let alive = true;
    adminHelpApi
      .get(id)
      .then(({ article }) => {
        if (!alive) return;
        setForm({ title: article.title, slug: article.slug, category: article.category, tags: article.tags.join(', '), content: article.content });
        setStatus(article.status);
      })
      .catch((err) => alive && setLoadError(readApiError(err).message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [id, editing]);

  const set = <K extends keyof Form>(key: K, value: Form[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: '' }));
  };

  const save = async (nextStatus: 'draft' | 'published') => {
    const found = validate(form);
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    const body: SaveHelpArticleRequest = {
      title: form.title.trim(),
      slug: form.slug.trim(),
      category: form.category,
      tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
      content: form.content,
      status: nextStatus,
    };
    setSaving(nextStatus);
    try {
      const { article } = id ? await adminHelpApi.update(id, body) : await adminHelpApi.create(body);
      notify(nextStatus === 'published' ? `“${article.title}” is published` : `“${article.title}” saved as a draft`, { variant: 'success' });
      navigate('/admin/help-articles');
    } catch (err) {
      const { message, fields } = readApiError(err);
      setErrors(fields as Record<string, string>);
      if (!Object.keys(fields).length) notify(message, { variant: 'error' });
    } finally {
      setSaving(null);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void save(status);
  };

  const back = (
    <Link to="/admin/help-articles" className="btn btn--ghost btn--sm">
      <ArrowLeft size={16} aria-hidden="true" /> All articles
    </Link>
  );

  if (loading) {
    return (
      <AccountPanel title="Edit help article" action={back}>
        <div className="hlp-admin-skeleton" aria-busy="true">
          <span />
          <span />
          <span />
        </div>
      </AccountPanel>
    );
  }

  if (loadError) {
    return (
      <AccountPanel title="Edit help article" action={back}>
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{loadError}</span>
        </div>
      </AccountPanel>
    );
  }

  return (
    <AccountPanel
      title={editing ? 'Edit help article' : 'New help article'}
      description={editing ? (status === 'published' ? 'Published: changes show in the Help Center as soon as you save.' : 'Draft: only admins can see it.') : 'Saved as a draft until you publish it.'}
      action={back}
    >
      <form className="hlp-form" onSubmit={submit} noValidate>
        <div className="hlp-form__grid">
          <label className="hlp-field hlp-field--wide">
            <span>Title</span>
            <input value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={150} aria-invalid={Boolean(errors.title)} required />
            {errors.title && <small className="hlp-field__error">{errors.title}</small>}
          </label>
          <label className="hlp-field">
            <span>Web address</span>
            <div className="hlp-field__prefix">
              <span>/help/</span>
              <input value={form.slug} onChange={(e) => set('slug', e.target.value.toLowerCase())} placeholder="made from the title" maxLength={80} aria-invalid={Boolean(errors.slug)} />
            </div>
            {errors.slug && <small className="hlp-field__error">{errors.slug}</small>}
          </label>
          <label className="hlp-field">
            <span>Category</span>
            <select value={form.category} onChange={(e) => set('category', e.target.value as HelpArticleCategory)}>
              {HELP_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {HELP_CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
          </label>
          <label className="hlp-field hlp-field--wide">
            <span>Tags</span>
            <input value={form.tags} onChange={(e) => set('tags', e.target.value)} placeholder="return, refund, damaged item" aria-invalid={Boolean(errors.tags)} />
            <small>Separate with commas. They help search and the assistant find the article.</small>
            {errors.tags && <small className="hlp-field__error">{errors.tags}</small>}
          </label>
        </div>

        <div className="hlp-field hlp-field--wide">
          <div className="hlp-content-head">
            <span id="hlp-content-label">Content</span>
            <div className="hlp-tabs hlp-tabs--small" role="tablist" aria-label="Content view">
              <button type="button" role="tab" aria-selected={!preview} className={!preview ? 'is-active' : ''} onClick={() => setPreview(false)}>
                <Pencil size={14} aria-hidden="true" /> Write
              </button>
              <button type="button" role="tab" aria-selected={preview} className={preview ? 'is-active' : ''} onClick={() => setPreview(true)}>
                <Eye size={14} aria-hidden="true" /> Preview
              </button>
            </div>
          </div>
          {preview ? (
            <div className="hlp-preview">{form.content.trim() ? <RichText text={form.content} /> : <p className="hlp-muted">Nothing to preview yet.</p>}</div>
          ) : (
            <textarea
              aria-labelledby="hlp-content-label"
              value={form.content}
              onChange={(e) => set('content', e.target.value)}
              rows={16}
              maxLength={CONTENT_MAX}
              aria-invalid={Boolean(errors.content)}
              placeholder={'Write in plain text.\n\nLeave a blank line between paragraphs.\n- Start a line with "- " for a list\n**bold** and [links](/my-orders) work too.'}
            />
          )}
          <small>
            {form.content.length.toLocaleString('en-US')} / {CONTENT_MAX.toLocaleString('en-US')} characters. State only facts that are true for the shop: the assistant quotes published articles to customers.
          </small>
          {errors.content && <small className="hlp-field__error">{errors.content}</small>}
        </div>

        <div className="hlp-form__actions">
          <button type="button" className="btn btn--ghost" disabled={Boolean(saving)} onClick={() => save('draft')}>
            {saving === 'draft' && <Loader2 className="spin" size={16} aria-hidden="true" />}
            {status === 'published' && editing ? 'Unpublish & save as draft' : 'Save draft'}
          </button>
          <button type="button" className="btn btn--primary" disabled={Boolean(saving)} onClick={() => save('published')}>
            {saving === 'published' && <Loader2 className="spin" size={16} aria-hidden="true" />}
            {status === 'published' && editing ? 'Save changes' : 'Publish'}
          </button>
        </div>
      </form>
    </AccountPanel>
  );
}
