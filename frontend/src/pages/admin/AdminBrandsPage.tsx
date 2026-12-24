import { AlertCircle, BadgeCheck, ExternalLink, Loader2, Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { brandApi, searchAllBrands } from '../../api/brandApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import BrandLogo from '../../components/brand/BrandLogo.tsx';
import BrandSelect, { NO_BRAND, type ChosenBrand } from '../../components/brand/BrandSelect.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import Pager from '../../components/common/Pager.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminBrand, BrandStatusFilter } from '../../types/brand.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { brandUrl } from '../../utils/brands.ts';
import { productCountText } from '../../utils/categories.ts';
import { formatDate } from '../../utils/orderStatus.ts';

const TABS: { value: BrandStatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];
const SEARCH_DELAY = 300;

type List = Awaited<ReturnType<typeof brandApi.adminList>>;

// /admin/brands: adding, editing, (de)activating and deleting brands.
export default function AdminBrandsPage() {
  const { notify } = useShop();
  const [list, setList] = useState<List | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [query, setQuery] = useState<{ search: string; status: BrandStatusFilter; page: number }>({ search: '', status: 'all', page: 1 });
  const [saving, setSaving] = useState('');
  const [toDeactivate, setToDeactivate] = useState<AdminBrand | null>(null);
  const [toDelete, setToDelete] = useState<AdminBrand | null>(null);
  const [keepProducts, setKeepProducts] = useState<'move' | 'remove'>('move');
  const [moveTo, setMoveTo] = useState<ChosenBrand>(NO_BRAND);
  const [deleting, setDeleting] = useState(false);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const call = ++latest.current; // an older, slower answer never replaces a newer one
    setLoading(true);
    setError('');
    try {
      const res = await brandApi.adminList(query);
      if (call !== latest.current) return;
      // The last brand of the last page was deleted: step back.
      if (!res.brands.length && res.total > 0 && query.page > 1) setQuery((q) => ({ ...q, page: res.pages }));
      else setList(res);
    } catch (err) {
      if (call === latest.current) setError(readApiError(err).message);
    } finally {
      if (call === latest.current) setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    document.title = 'Brands | ShopSphere admin';
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const search = text.trim();
    const timer = setTimeout(() => setQuery((q) => (q.search === search ? q : { ...q, search, page: 1 })), SEARCH_DELAY);
    return () => clearTimeout(timer);
  }, [text]);

  const setStatus = async (b: AdminBrand, isActive: boolean) => {
    setSaving(b.id);
    try {
      const { message } = await brandApi.setStatus(b.id, isActive);
      notify(message, { title: isActive ? 'Brand activated' : 'Brand deactivated' });
      await load();
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t change the status', variant: 'error' });
    } finally {
      setSaving('');
      setToDeactivate(null);
    }
  };

  const askDelete = (b: AdminBrand) => {
    setKeepProducts('move');
    setMoveTo(NO_BRAND);
    setToDelete(b);
  };

  const products = toDelete?.totalProductCount ?? 0;
  const onDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      const { message } = await brandApi.remove(
        toDelete.id,
        !products ? {} : keepProducts === 'move' && moveTo.id ? { moveProductsTo: moveTo.id } : { removeFromProducts: true },
      );
      notify(message, { title: 'Brand deleted' });
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t delete the brand', variant: 'error' });
    } finally {
      // Also after a problem: something changed since the list loaded (e.g. a new product).
      setToDelete(null);
      setDeleting(false);
      load();
    }
  };

  const addButton = (
    <Link to="/admin/brands/new" className="btn btn--primary btn--sm">
      <Plus size={16} aria-hidden="true" /> Add brand
    </Link>
  );
  const filtered = Boolean(query.search) || query.status !== 'all';

  return (
    <AccountPanel title="Brands" description="Active brands have their own page in the shop and can be chosen for products." action={addButton}>
      <div className="admin-filters" role="tablist" aria-label="Filter by status">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={query.status === t.value}
            className={query.status === t.value ? 'is-active' : ''}
            onClick={() => setQuery((q) => ({ ...q, status: t.value, page: 1 }))}
          >
            {t.label}
            <span>{list?.counts[t.value] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="seller-toolbar admin-products-toolbar">
        <div className="seller-search" role="search">
          <Search size={16} aria-hidden="true" />
          <input type="search" placeholder="Brand name" aria-label="Search brands" value={text} onChange={(e) => setText(e.target.value)} maxLength={40} />
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={load} disabled={loading} aria-label="Refresh list" title="Refresh">
          <RefreshCw size={15} className={loading ? 'spin' : ''} aria-hidden="true" />
        </button>
      </div>

      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load the brands"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              <RefreshCw size={15} aria-hidden="true" /> Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !list ? (
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading brands">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : list.brands.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<Search size={26} />}
            title="No matching brands"
            action={
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  setText('');
                  setQuery({ search: '', status: 'all', page: 1 });
                }}
              >
                Clear filters
              </button>
            }
          >
            Try another name or status.
          </EmptyState>
        ) : (
          <EmptyState icon={<BadgeCheck size={26} />} title="No brands yet" action={addButton}>
            Add your first brand. Products that already carry its name are linked to it.
          </EmptyState>
        )
      ) : (
        <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`}>
          <table className="admin-table seller-table admin-cats">
            <thead>
              <tr>
                <th scope="col">Brand</th>
                <th scope="col">Products</th>
                <th scope="col">Status</th>
                <th scope="col">Updated</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.brands.map((b) => (
                <tr key={b.id} className={b.isActive ? '' : 'is-hidden'}>
                  <td data-label="Brand">
                    <div className="admin-cats__name">
                      <BrandLogo name={b.name} logo={b.logo} size={44} />
                      <div>
                        <Link to={`/admin/brands/${b.id}/edit`} className="admin-table__name">
                          {b.name}
                        </Link>
                        <small>/{b.slug}</small>
                      </div>
                    </div>
                  </td>
                  <td data-label="Products">
                    <div>
                      <strong>{b.totalProductCount}</strong>
                      {b.totalProductCount !== b.productCount && <small>{b.productCount} in the shop</small>}
                    </div>
                  </td>
                  <td data-label="Status">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={b.isActive}
                      aria-label={`${b.name} is active`}
                      className="switch-btn"
                      onClick={() => (b.isActive ? setToDeactivate(b) : setStatus(b, true))}
                      disabled={Boolean(saving)}
                      title={b.isActive ? 'Deactivate' : 'Activate'}
                    >
                      <span className="switch-btn__track">{saving === b.id && <Loader2 size={12} className="spin" />}</span>
                      {b.isActive ? 'Active' : 'Inactive'}
                    </button>
                  </td>
                  <td data-label="Updated">
                    <span className="admin-products-table__date">{formatDate(b.updatedAt)}</span>
                  </td>
                  <td className="admin-table__actions">
                    {b.isActive && (
                      <Link to={brandUrl(b.slug)} className="btn btn--ghost btn--sm" aria-label={`View ${b.name} in the shop`} title="View in shop">
                        <ExternalLink size={14} aria-hidden="true" />
                      </Link>
                    )}
                    <Link to={`/admin/brands/${b.id}/edit`} className="btn btn--ghost btn--sm" aria-label={`Edit ${b.name}`} title="Edit">
                      <Pencil size={14} aria-hidden="true" />
                    </Link>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm admin-table__cancel"
                      onClick={() => askDelete(b)}
                      aria-label={`Delete ${b.name}`}
                      title="Delete"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={list.page} pages={list.pages} disabled={loading} onPage={(page) => setQuery((q) => ({ ...q, page }))} />
        </div>
      )}

      <ConfirmDialog
        open={Boolean(toDeactivate)}
        title={`Deactivate “${toDeactivate?.name ?? ''}”?`}
        message={`Its page and its place in the brand lists are hidden from customers.${
          toDeactivate?.productCount ? ` Its ${productCountText(toDeactivate.productCount)} stay in the shop.` : ''
        } You can activate it again at any time.`}
        confirmLabel="Deactivate"
        busy={Boolean(saving)}
        onConfirm={() => toDeactivate && setStatus(toDeactivate, false)}
        onCancel={() => setToDeactivate(null)}
      />

      <ConfirmDialog
        open={Boolean(toDelete)}
        title={`Delete “${toDelete?.name ?? ''}”?`}
        message={
          products
            ? `${productCountText(products)} ${products === 1 ? 'has' : 'have'} this brand. No product is deleted; choose what happens to ${products === 1 ? 'it' : 'them'}. This can’t be undone.`
            : 'It has no products. Its page will disappear. This can’t be undone.'
        }
        confirmLabel={products && keepProducts === 'move' ? 'Move products and delete' : 'Delete brand'}
        busy={deleting}
        confirmDisabled={Boolean(products) && keepProducts === 'move' && !moveTo.id}
        onConfirm={onDelete}
        onCancel={() => setToDelete(null)}
      >
        {products > 0 && toDelete && (
          <fieldset className="brand-delete" disabled={deleting}>
            <legend className="sr-only">What happens to its products</legend>
            <label>
              <input type="radio" name="brand-products" checked={keepProducts === 'move'} onChange={() => setKeepProducts('move')} />
              Move them to another brand
            </label>
            {keepProducts === 'move' && (
              <BrandSelect label="Move products to" value={moveTo} onChange={setMoveTo} search={searchAllBrands} excludeId={toDelete.id} disabled={deleting} />
            )}
            <label>
              <input type="radio" name="brand-products" checked={keepProducts === 'remove'} onChange={() => setKeepProducts('remove')} />
              Leave them without a brand
            </label>
          </fieldset>
        )}
      </ConfirmDialog>
    </AccountPanel>
  );
}
