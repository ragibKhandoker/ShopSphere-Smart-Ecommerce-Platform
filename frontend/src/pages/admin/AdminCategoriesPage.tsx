import { AlertCircle, CornerDownRight, ExternalLink, FolderPlus, Loader2, Pencil, Plus, RefreshCw, Search, Shapes, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { categoryApi } from '../../api/categoryApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import CategoryImage from '../../components/category/CategoryImage.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import { useCategories } from '../../context/CategoryContext.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminCategory } from '../../types/category.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { categoryUrl, optionLabel, productCountText } from '../../utils/categories.ts';
import { formatDate } from '../../utils/orderStatus.ts';

type StatusFilter = 'all' | 'active' | 'inactive';
const TABS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];

const subText = (n: number) => `${n} sub-categor${n === 1 ? 'y' : 'ies'}`;

// /admin/categories: the whole tree as a table (parents above their sub-categories). Every
// change also reloads the shop's own menus, so they never show an old list.
export default function AdminCategoriesPage() {
  const { notify } = useShop();
  const { reload: reloadMenus } = useCategories();
  const [categories, setCategories] = useState<AdminCategory[] | null>(null);
  const [maxLevels, setMaxLevels] = useState(4);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [toggling, setToggling] = useState('');
  const [toDelete, setToDelete] = useState<AdminCategory | null>(null);
  const [moveTo, setMoveTo] = useState('');
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await categoryApi.adminList();
      setCategories(res.categories);
      setMaxLevels(res.maxLevels);
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    document.title = 'Categories | ShopSphere admin';
    load();
  }, [load]);

  const all = categories ?? [];
  const counts: Record<StatusFilter, number> = {
    all: all.length,
    active: all.filter((c) => c.isActive).length,
    inactive: all.filter((c) => !c.isActive).length,
  };
  const query = search.trim().toLowerCase();
  const filtered = Boolean(query) || status !== 'all';
  const rows = useMemo(
    () =>
      (categories ?? []).filter(
        (c) =>
          (status === 'all' || c.isActive === (status === 'active')) &&
          (!query || c.name.toLowerCase().includes(query) || c.slug.includes(query)),
      ),
    [categories, status, query],
  );

  const onToggle = async (c: AdminCategory) => {
    setToggling(c.id);
    try {
      await categoryApi.setStatus(c.id, !c.isActive);
      await Promise.all([load(), reloadMenus()]);
      const below = c.childCount ? ' and everything below it' : '';
      notify(c.isActive ? `“${c.name}”${below} is now hidden from the menus and category pages.` : `“${c.name}” is active again.`, {
        title: c.isActive ? 'Category deactivated' : 'Category activated',
      });
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t change the status', variant: 'error' });
    } finally {
      setToggling('');
    }
  };

  const askDelete = (c: AdminCategory) => {
    setMoveTo('');
    setToDelete(c);
  };

  const blocked = Boolean(toDelete?.childCount);
  const mustMove = Boolean(!blocked && toDelete?.productCount);

  const onDelete = async () => {
    if (!toDelete || blocked) return setToDelete(null);
    setDeleting(true);
    try {
      const { message } = await categoryApi.remove(toDelete.id, moveTo || undefined);
      notify(message, { title: 'Category deleted' });
      setToDelete(null);
      await Promise.all([load(), reloadMenus()]);
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t delete the category', variant: 'error' });
      // Something changed since the list loaded (e.g. a new product): show the current numbers.
      setToDelete(null);
      load();
    } finally {
      setDeleting(false);
    }
  };

  const addButton = (
    <Link to="/admin/categories/new" className="btn btn--primary btn--sm">
      <FolderPlus size={16} aria-hidden="true" /> Add category
    </Link>
  );

  const deleteMessage = !toDelete
    ? ''
    : blocked
      ? `It has ${subText(toDelete.childCount)}. Delete those first, or edit them to give them another parent.`
      : mustMove
        ? `It has ${productCountText(toDelete.productCount)}. Choose where to move ${toDelete.productCount === 1 ? 'it' : 'them'}; then “${toDelete.name}” is deleted. This can’t be undone.`
        : 'It has no products. Its page and menu link will disappear. This can’t be undone.';

  return (
    <AccountPanel title="Categories" description="The menus, category pages and product forms all follow this list." action={addButton}>
      <div className="admin-filters" role="tablist" aria-label="Filter by status">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={status === t.value}
            className={status === t.value ? 'is-active' : ''}
            onClick={() => setStatus(t.value)}
          >
            {t.label}
            <span>{counts[t.value]}</span>
          </button>
        ))}
      </div>

      <div className="seller-toolbar admin-products-toolbar">
        <div className="seller-search" role="search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            placeholder="Category name or slug"
            aria-label="Search categories"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            maxLength={80}
          />
        </div>
        <button type="button" className="btn btn--ghost btn--sm" onClick={load} disabled={loading} aria-label="Refresh list" title="Refresh">
          <RefreshCw size={15} className={loading ? 'spin' : ''} aria-hidden="true" />
        </button>
      </div>

      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load the categories"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              <RefreshCw size={15} aria-hidden="true" /> Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !categories ? (
        <div className="acc-skeleton-lines" aria-busy="true" aria-label="Loading categories">
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<Search size={26} />}
            title="No matching categories"
            action={
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  setSearch('');
                  setStatus('all');
                }}
              >
                Clear filters
              </button>
            }
          >
            Try another name or status.
          </EmptyState>
        ) : (
          <EmptyState icon={<Shapes size={26} />} title="No categories yet" action={addButton}>
            Add a main category such as Electronics, then sub-categories below it.
          </EmptyState>
        )
      ) : (
        <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`}>
          <table className="admin-table seller-table admin-cats">
            <thead>
              <tr>
                <th scope="col">Category</th>
                <th scope="col">Parent</th>
                <th scope="col">Products</th>
                <th scope="col">Status</th>
                <th scope="col">Created</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className={c.visible ? '' : 'is-hidden'}>
                  <td data-label="Category">
                    {/* Filtered lists leave parents out, so they aren't indented. */}
                    <div className="admin-cats__name" style={{ paddingLeft: filtered ? 0 : (c.level - 1) * 22 }}>
                      {!filtered && c.level > 1 && <CornerDownRight size={15} className="admin-cats__branch" aria-hidden="true" />}
                      <CategoryImage image={c.image} size={c.level === 1 ? 44 : 36} />
                      <div>
                        <Link to={`/admin/categories/${c.id}/edit`} className="admin-table__name">
                          {c.name}
                        </Link>
                        <small>/{c.slug}</small>
                      </div>
                    </div>
                  </td>
                  <td data-label="Parent">
                    <span className={c.parentName ? '' : 'admin-cats__main'}>{c.parentName ?? 'Main category'}</span>
                  </td>
                  <td data-label="Products">
                    <div>
                      <strong>{c.totalProductCount}</strong>
                      {c.childCount > 0 && <small>{subText(c.childCount)}</small>}
                    </div>
                  </td>
                  <td data-label="Status">
                    <div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={c.isActive}
                        aria-label={`${c.name} is active`}
                        className="switch-btn"
                        onClick={() => onToggle(c)}
                        disabled={Boolean(toggling)}
                        title={c.isActive ? 'Deactivate' : 'Activate'}
                      >
                        <span className="switch-btn__track">{toggling === c.id && <Loader2 size={12} className="spin" />}</span>
                        {c.isActive ? 'Active' : 'Inactive'}
                      </button>
                      {c.isActive && !c.visible && <small>Hidden by its parent</small>}
                    </div>
                  </td>
                  <td data-label="Created">
                    <span className="admin-products-table__date">{c.createdAt ? formatDate(c.createdAt) : '—'}</span>
                  </td>
                  <td className="admin-table__actions">
                    {c.visible && (
                      <Link to={categoryUrl(c)} className="btn btn--ghost btn--sm" aria-label={`View ${c.name} in the shop`} title="View in shop">
                        <ExternalLink size={14} aria-hidden="true" />
                      </Link>
                    )}
                    {c.level < maxLevels && (
                      <Link
                        to={`/admin/categories/new?parent=${c.id}`}
                        className="btn btn--ghost btn--sm"
                        aria-label={`Add a sub-category to ${c.name}`}
                        title="Add sub-category"
                      >
                        <Plus size={14} aria-hidden="true" />
                      </Link>
                    )}
                    <Link to={`/admin/categories/${c.id}/edit`} className="btn btn--ghost btn--sm" aria-label={`Edit ${c.name}`} title="Edit">
                      <Pencil size={14} aria-hidden="true" />
                    </Link>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm admin-table__cancel"
                      onClick={() => askDelete(c)}
                      aria-label={`Delete ${c.name}`}
                      title="Delete"
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(toDelete)}
        title={blocked ? `“${toDelete?.name}” can’t be deleted yet` : `Delete “${toDelete?.name ?? ''}”?`}
        message={deleteMessage}
        confirmLabel={mustMove ? 'Move products and delete' : 'Delete category'}
        busy={deleting}
        confirmDisabled={blocked || (mustMove && !moveTo)}
        onConfirm={onDelete}
        onCancel={() => !deleting && setToDelete(null)}
      >
        {mustMove && (
          <label className="move-products">
            <span>Move products to</span>
            <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} disabled={deleting}>
              <option value="">Choose a category</option>
              {all
                .filter((c) => c.id !== toDelete?.id)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {optionLabel(c.name, c.level)}
                    {c.visible ? '' : ' (hidden)'}
                  </option>
                ))}
            </select>
          </label>
        )}
      </ConfirmDialog>
    </AccountPanel>
  );
}
