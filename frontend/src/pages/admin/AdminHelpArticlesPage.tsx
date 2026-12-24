import type { AdminHelpArticle, AdminHelpArticleListResponse, HelpArticleCategory, HelpArticleStatus } from '@shopsphere/shared';
import { AlertCircle, BookOpen, Eye, EyeOff, ExternalLink, Pencil, Plus, Search, SearchX, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { adminHelpApi } from '../../api/helpApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import Pagination from '../../components/common/Pagination.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { HELP_CATEGORIES, HELP_CATEGORY_LABELS } from '../../utils/help.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

const TABS: ['all' | HelpArticleStatus, string][] = [
  ['all', 'All'],
  ['published', 'Published'],
  ['draft', 'Drafts'],
];

type Pending = { kind: 'delete' | 'publish' | 'unpublish'; article: AdminHelpArticle };

// /admin/help-articles: the Help Center's articles (docs/AI_TOOL_BASED_ANSWERS.md). Only published ones are shown in
// the Help Center and used by the shopping assistant.
export default function AdminHelpArticlesPage() {
  const [params, setParams] = useSearchParams();
  const rawStatus = params.get('status');
  const status = TABS.some(([v]) => v === rawStatus) ? (rawStatus as 'all' | HelpArticleStatus) : 'all';
  const rawCategory = params.get('category') as HelpArticleCategory | null;
  const category = rawCategory && HELP_CATEGORIES.includes(rawCategory) ? rawCategory : undefined;
  const search = params.get('search') ?? '';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);

  const { notify } = useShop();
  const [text, setText] = useState(search);
  const [data, setData] = useState<AdminHelpArticleListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = 'Help articles | ShopSphere Admin';
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await adminHelpApi.list({ status, category, search: search || undefined, page, limit: 20 }));
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [status, category, search, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const setParam = (key: string, value: string | undefined) => {
    const p = new URLSearchParams(params);
    if (value) p.set(key, value);
    else p.delete(key);
    p.delete('page');
    setParams(p);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setParam('search', text.trim() || undefined);
  };

  const hrefFor = (n: number) => {
    const p = new URLSearchParams(params);
    if (n > 1) p.set('page', String(n));
    else p.delete('page');
    const q = p.toString();
    return `/admin/help-articles${q ? `?${q}` : ''}`;
  };

  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      if (pending.kind === 'delete') {
        await adminHelpApi.remove(pending.article.id);
        notify(`Deleted “${pending.article.title}”`);
      } else {
        await adminHelpApi.update(pending.article.id, { status: pending.kind === 'publish' ? 'published' : 'draft' });
        notify(pending.kind === 'publish' ? `Published “${pending.article.title}”` : `“${pending.article.title}” is a draft again`, { variant: 'success' });
      }
      setPending(null);
      await load();
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const dialog = pending
    ? {
        delete: { title: 'Delete this article?', message: `“${pending.article.title}” is removed from the Help Center for good. The assistant stops using it.`, label: 'Delete', tone: 'danger' as const },
        publish: { title: 'Publish this article?', message: 'Customers see it in the Help Center, and the shopping assistant can answer from it.', label: 'Publish', tone: 'primary' as const },
        unpublish: { title: 'Unpublish this article?', message: 'It disappears from the Help Center and the assistant stops using it. You can publish it again later.', label: 'Unpublish', tone: 'danger' as const },
      }[pending.kind]
    : null;

  return (
    <AccountPanel
      title="Help articles"
      description="The Help Center’s guides. Published articles are what customers read and what the shopping assistant answers from."
      action={
        <Link to="/admin/help-articles/new" className="btn btn--primary btn--sm">
          <Plus size={16} aria-hidden="true" /> New article
        </Link>
      }
    >
      <div className="hlp-admin-bar">
        <div className="hlp-tabs" role="tablist" aria-label="Status">
          {TABS.map(([value, label]) => (
            <button key={value} type="button" role="tab" aria-selected={status === value} className={status === value ? 'is-active' : ''} onClick={() => setParam('status', value === 'all' ? undefined : value)}>
              {label}
            </button>
          ))}
        </div>
        <select aria-label="Category" value={category ?? ''} onChange={(e) => setParam('category', e.target.value || undefined)}>
          <option value="">All categories</option>
          {HELP_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {HELP_CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
        <form className="hlp-admin-search" role="search" onSubmit={submit}>
          <Search size={16} aria-hidden="true" />
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search title, tags, text" aria-label="Search articles" maxLength={80} />
        </form>
      </div>

      {error ? (
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={load}>
            Try again
          </button>
        </div>
      ) : loading && !data ? (
        <div className="hlp-admin-skeleton" aria-busy="true">
          {Array.from({ length: 5 }, (_, i) => (
            <span key={i} />
          ))}
        </div>
      ) : data && data.articles.length === 0 ? (
        search || category || status !== 'all' ? (
          <EmptyState icon={<SearchX size={26} />} title="No articles match">
            Try other words or another filter.
          </EmptyState>
        ) : (
          <EmptyState
            icon={<BookOpen size={26} />}
            title="No help articles yet"
            action={
              <Link to="/admin/help-articles/new" className="btn btn--primary btn--sm">
                Write the first one
              </Link>
            }
          >
            Articles you publish appear in the Help Center and help the shopping assistant answer customers.
          </EmptyState>
        )
      ) : (
        <div className={`hlp-admin-table${loading ? ' is-loading' : ''}`}>
          <table>
            <thead>
              <tr>
                <th scope="col">Article</th>
                <th scope="col">Category</th>
                <th scope="col">Status</th>
                <th scope="col">Last change</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data?.articles.map((a) => (
                <tr key={a.id}>
                  <td data-label="Article">
                    <Link to={`/admin/help-articles/${a.id}/edit`} className="hlp-admin-title">
                      {a.title}
                    </Link>
                    <span className="hlp-admin-slug">/help/{a.slug}</span>
                  </td>
                  <td data-label="Category">{HELP_CATEGORY_LABELS[a.category]}</td>
                  <td data-label="Status">
                    <span className={`hlp-status hlp-status--${a.status}`}>{a.status === 'published' ? 'Published' : 'Draft'}</span>
                  </td>
                  <td data-label="Last change">
                    <span>{formatDateTime(a.updatedAt)}</span>
                    <span className="hlp-admin-by">{a.lastUpdatedBy ? a.lastUpdatedBy.name : 'Starter article'}</span>
                  </td>
                  <td className="hlp-admin-actions">
                    {a.status === 'published' && (
                      <a href={`/help/${a.slug}`} target="_blank" rel="noreferrer" className="btn btn--ghost btn--sm" aria-label={`View “${a.title}” in the Help Center`}>
                        <ExternalLink size={14} />
                      </a>
                    )}
                    <Link to={`/admin/help-articles/${a.id}/edit`} className="btn btn--ghost btn--sm" aria-label={`Edit “${a.title}”`}>
                      <Pencil size={14} />
                    </Link>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => setPending({ kind: a.status === 'published' ? 'unpublish' : 'publish', article: a })}
                      aria-label={a.status === 'published' ? `Unpublish “${a.title}”` : `Publish “${a.title}”`}
                      title={a.status === 'published' ? 'Unpublish' : 'Publish'}
                    >
                      {a.status === 'published' ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                    <button type="button" className="btn btn--ghost btn--sm hlp-danger" onClick={() => setPending({ kind: 'delete', article: a })} aria-label={`Delete “${a.title}”`}>
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.pages > 1 && <Pagination page={page} pages={data.pages} hrefFor={hrefFor} />}

      <ConfirmDialog
        open={Boolean(pending)}
        title={dialog?.title ?? ''}
        message={dialog?.message ?? ''}
        confirmLabel={dialog?.label}
        tone={dialog?.tone}
        busy={busy}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </AccountPanel>
  );
}
