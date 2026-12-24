import type { AdminLegalPageListResponse, AdminLegalPageSummary } from '@shopsphere/shared';
import { AlertCircle, AlertTriangle, Archive, ExternalLink, FileWarning, Pencil, Plus, ScrollText, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { adminLegalApi } from '../../api/legalApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import BusinessDetailsForm from '../../components/legal/BusinessDetailsForm.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { PAGE_STATUS_LABELS } from '../../utils/legal.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

type Pending = { kind: 'archive' | 'delete'; page: AdminLegalPageSummary };

// /admin/legal-pages (docs/LEGAL_PAGES.md): the pages with their state, and the business details they quote.
export default function AdminLegalPagesPage() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'business' ? 'business' : 'pages';
  const { notify } = useShop();
  const [data, setData] = useState<AdminLegalPageListResponse | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = 'Legal pages | ShopSphere Admin';
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      setData(await adminLegalApi.list());
    } catch (err) {
      setError(readApiError(err).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, tab]);

  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      if (pending.kind === 'archive') await adminLegalApi.archive(pending.page.id);
      else await adminLegalApi.remove(pending.page.id);
      notify(pending.kind === 'archive' ? `“${pending.page.title}” is no longer on the site` : `Deleted “${pending.page.title}”`, { variant: 'success' });
      setPending(null);
      await load();
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const unpublished = data?.pages.filter((p) => p.system && p.status !== 'published').length ?? 0;
  const undecided = data?.tokens.filter((t) => t.missing) ?? [];

  return (
    <AccountPanel
      title="Legal pages"
      description="The company and policy pages in the footer. Visitors only see what you publish."
      action={
        <Link to="/admin/legal-pages/new" className="btn btn--primary btn--sm">
          <Plus size={16} aria-hidden="true" /> New page
        </Link>
      }
    >
      <div className="hlp-admin-bar">
        <div className="hlp-tabs" role="tablist" aria-label="Legal pages">
          <button type="button" role="tab" aria-selected={tab === 'pages'} className={tab === 'pages' ? 'is-active' : ''} onClick={() => setParams({})}>
            Pages
          </button>
          <button type="button" role="tab" aria-selected={tab === 'business'} className={tab === 'business' ? 'is-active' : ''} onClick={() => setParams({ tab: 'business' })}>
            Business details{undecided.length > 0 && <span className="lgl-count">{undecided.length}</span>}
          </button>
        </div>
      </div>

      {tab === 'business' ? (
        <BusinessDetailsForm onSaved={load} />
      ) : error ? (
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={load}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <div className="hlp-admin-skeleton" aria-busy="true">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} />
          ))}
        </div>
      ) : (
        <>
          {(unpublished > 0 || undecided.length > 0) && (
            <div className="lgl-note lgl-note--warning">
              <AlertTriangle size={20} aria-hidden="true" />
              <div>
                {unpublished > 0 && (
                  <p>
                    <strong>
                      {unpublished} standard {unpublished === 1 ? 'page isn’t' : 'pages aren’t'} published.
                    </strong>{' '}
                    The texts are drafts, not legal advice. Read them, correct them, and have a lawyer check them before you publish.
                  </p>
                )}
                {undecided.length > 0 && (
                  <p>
                    Still to confirm: {undecided.map((t) => t.label).join('; ')}. <Link to="?tab=business">Fill in the business details</Link>. The commission is set under <Link to="/admin/sellers">Sellers</Link>.
                  </p>
                )}
              </div>
            </div>
          )}
          {data.pages.length === 0 ? (
            <EmptyState icon={<ScrollText size={26} />} title="No legal pages yet">
              The six standard drafts are added when the server starts.
            </EmptyState>
          ) : (
            <div className="hlp-admin-table">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Page</th>
                    <th scope="col">Status</th>
                    <th scope="col">Version</th>
                    <th scope="col">Last change</th>
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.pages.map((p) => (
                    <tr key={p.id}>
                      <td data-label="Page">
                        <Link to={`/admin/legal-pages/${p.id}`} className="hlp-admin-title">
                          {p.title}
                        </Link>
                        <span className="hlp-admin-slug">{p.path}</span>
                        {p.missing.length > 0 && (
                          <span className="lgl-flag">
                            <FileWarning size={13} aria-hidden="true" /> {p.missing.length} {p.missing.length === 1 ? 'detail' : 'details'} to confirm
                          </span>
                        )}
                      </td>
                      <td data-label="Status">
                        <span className={`hlp-status hlp-status--${p.status === 'published' ? 'published' : 'draft'}`}>{PAGE_STATUS_LABELS[p.status]}</span>
                        {p.version > 0 && p.hasDraftChanges && <span className="lgl-flag">Unpublished changes</span>}
                        {p.factsChanged && <span className="lgl-flag lgl-flag--warning">A quoted fact has changed: publish again</span>}
                      </td>
                      <td data-label="Version">
                        {p.version > 0 ? `v${p.version}` : '–'}
                        {p.publishedAt && <span className="hlp-admin-by">{formatDateTime(p.publishedAt)}</span>}
                      </td>
                      <td data-label="Last change">
                        <span>{formatDateTime(p.updatedAt)}</span>
                        <span className="hlp-admin-by">{p.updatedBy ? p.updatedBy.name : 'Starter draft'}</span>
                      </td>
                      <td className="hlp-admin-actions">
                        {p.status === 'published' && (
                          <a href={p.path} target="_blank" rel="noreferrer" className="btn btn--ghost btn--sm" aria-label={`View “${p.title}” on the site`} title="View on the site">
                            <ExternalLink size={14} />
                          </a>
                        )}
                        <Link to={`/admin/legal-pages/${p.id}`} className="btn btn--ghost btn--sm" aria-label={`Edit “${p.title}”`} title="Edit">
                          <Pencil size={14} />
                        </Link>
                        {p.status === 'published' && (
                          <button type="button" className="btn btn--ghost btn--sm hlp-danger" onClick={() => setPending({ kind: 'archive', page: p })} aria-label={`Archive “${p.title}”`} title="Archive">
                            <Archive size={14} />
                          </button>
                        )}
                        {!p.system && p.version === 0 && (
                          <button type="button" className="btn btn--ghost btn--sm hlp-danger" onClick={() => setPending({ kind: 'delete', page: p })} aria-label={`Delete “${p.title}”`} title="Delete">
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <ConfirmDialog
        open={Boolean(pending)}
        title={pending?.kind === 'delete' ? 'Delete this draft?' : 'Take this page off the site?'}
        message={
          pending?.kind === 'delete'
            ? `“${pending.page.title}” was never published. It is deleted for good.`
            : `Visitors can’t read “${pending?.page.title ?? ''}” any more. Its versions and who accepted them are kept, and you can publish it again.`
        }
        confirmLabel={pending?.kind === 'delete' ? 'Delete' : 'Archive'}
        busy={busy}
        onConfirm={confirm}
        onCancel={() => setPending(null)}
      />
    </AccountPanel>
  );
}
