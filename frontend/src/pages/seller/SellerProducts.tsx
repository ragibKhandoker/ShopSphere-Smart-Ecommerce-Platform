import {
  AlertCircle,
  Boxes,
  ChevronLeft,
  ChevronRight,
  EyeOff,
  PackagePlus,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { sellerApi } from '../../api/sellerApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import { ModerationStatusBadge } from '../../components/moderation/moderationUi.tsx';
import ModerationAttention from '../../components/seller/ModerationAttention.tsx';
import SellerStatusBanner from '../../components/seller/SellerStatusBanner.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useCategories } from '../../context/CategoryContext.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { SellerProduct, StockFilter } from '../../types/seller.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatPrice } from '../../utils/format.js';

const FILTERS: { value: StockFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'in_stock', label: 'In stock' },
  { value: 'low_stock', label: 'Low stock' },
  { value: 'out_of_stock', label: 'Out of stock' },
  { value: 'hidden', label: 'Hidden' },
];

function StockChip({ stock, threshold }: { stock: number; threshold: number }) {
  if (stock <= 0) return <span className="stock-chip stock-chip--out">Out of stock</span>;
  if (stock <= threshold) return <span className="stock-chip stock-chip--low">{stock} left</span>;
  return <span className="stock-chip stock-chip--ok">{stock} in stock</span>;
}

// /seller/products: the seller's own products, with search, stock filters, edit and delete.
export default function SellerProducts() {
  const { user } = useAuth();
  const { notify } = useShop();
  const { categories } = useCategories();
  const approved = user?.seller?.status === 'approved';

  // In the address, so Back and the edit page return to the same place in the list.
  const [params, setParams] = useSearchParams();
  const filter = FILTERS.find((f) => f.value === params.get('stock'))?.value ?? 'all';
  const query = (params.get('search') ?? '').slice(0, 80);
  const page = Math.max(1, Math.trunc(Number(params.get('page'))) || 1);
  const show = useCallback(
    (to: { filter?: StockFilter; query?: string; page?: number }, replace = false) =>
      setParams(
        (now) => {
          const next = new URLSearchParams(now);
          const put = (name: string, value?: string) => (value ? next.set(name, value) : next.delete(name));
          if (to.filter !== undefined) put('stock', to.filter === 'all' ? '' : to.filter);
          if (to.query !== undefined) put('search', to.query);
          // Another filter or search starts at its first page.
          put('page', to.page && to.page > 1 ? String(to.page) : '');
          return next;
        },
        { replace },
      ),
    [setParams],
  );
  const listAddress = params.toString() ? `?${params}` : '';

  const [search, setSearch] = useState(query);
  useEffect(() => setSearch(query), [query]);
  const [data, setData] = useState<{ products: SellerProduct[]; total: number; pages: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toDelete, setToDelete] = useState<SellerProduct | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Only the answer to the last question counts: a slow one for an earlier filter may arrive after it.
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = ++asked.current;
    setLoading(true);
    setError('');
    try {
      const res = await sellerApi.products({ stock: filter, search: query, page, limit: 10 });
      if (mine !== asked.current) return;
      // Past the end: the last products of this page were deleted.
      if (!res.products.length && page > res.pages) return show({ page: res.pages }, true);
      setData(res);
    } catch (err) {
      if (mine === asked.current) setError(readApiError(err).message);
    } finally {
      if (mine === asked.current) setLoading(false);
    }
  }, [filter, query, page, show]);

  useEffect(() => {
    document.title = 'My products | Seller Center';
    void load();
    return () => {
      asked.current += 1;
    };
  }, [load]);

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    show({ query: search.trim() });
  };

  const onDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await sellerApi.deleteProduct(toDelete.id);
      notify(`“${toDelete.title}” was removed from your shop.`, { title: 'Product deleted' });
      void load();
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t delete the product', variant: 'error' });
      // It may be gone already (deleted in another tab): show the list as it is now.
      void load();
    } finally {
      setToDelete(null);
      setDeleting(false);
    }
  };

  const addButton = approved ? (
    <Link to="/seller/products/new" className="btn btn--primary btn--sm">
      <PackagePlus size={16} aria-hidden="true" /> Add product
    </Link>
  ) : (
    <button type="button" className="btn btn--primary btn--sm" disabled title="Available once your shop is approved">
      <PackagePlus size={16} aria-hidden="true" /> Add product
    </button>
  );

  return (
    <div className="seller-page">
      {user?.seller && <SellerStatusBanner seller={user.seller} />}

      {approved && <ModerationAttention />}

      <AccountPanel title="My products" description="Everything you sell on ShopSphere. Keep prices and stock up to date." action={addButton}>
        <div className="seller-toolbar">
          <form className="seller-search" onSubmit={onSearch} role="search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              placeholder="Search by name or brand"
              aria-label="Search your products"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={80}
            />
            {query && (
              <button
                type="button"
                className="seller-search__clear"
                aria-label="Clear search"
                onClick={() => {
                  setSearch('');
                  show({ query: '' });
                }}
              >
                <X size={15} />
              </button>
            )}
          </form>
          <div className="admin-filters" role="tablist" aria-label="Filter by stock">
            {FILTERS.map((f) => (
              <button
                key={f.value}
                type="button"
                role="tab"
                aria-selected={filter === f.value}
                className={filter === f.value ? 'is-active' : ''}
                onClick={() => show({ filter: f.value })}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {error ? (
          <EmptyState
            icon={<AlertCircle size={26} />}
            title="Couldn’t load your products"
            action={
              <button type="button" className="btn btn--ghost" onClick={load}>
                <RefreshCw size={15} aria-hidden="true" /> Try again
              </button>
            }
          >
            {error}
          </EmptyState>
        ) : !data ? (
          <div className="acc-skeleton-lines" aria-hidden="true">
            <span className="skeleton" />
            <span className="skeleton" />
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        ) : data.products.length === 0 ? (
          query || filter !== 'all' ? (
            <EmptyState icon={<Search size={26} />} title="No matching products">
              Try another search or filter.
            </EmptyState>
          ) : (
            <EmptyState
              icon={<Boxes size={26} />}
              title="No products yet"
              action={approved ? addButton : undefined}
            >
              {approved
                ? 'Add your first product: a name, price, stock and a photo link is all it takes.'
                : 'You can add products as soon as your shop is approved.'}
            </EmptyState>
          )
        ) : (
          <>
            <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`}>
              <table className="admin-table seller-table">
                <thead>
                  <tr>
                    <th scope="col">Product</th>
                    <th scope="col">Price</th>
                    <th scope="col">Stock</th>
                    <th scope="col">Sold</th>
                    <th scope="col">Status</th>
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.products.map((p) => (
                    <tr key={p.id}>
                      <td data-label="Product">
                        <div className="seller-product">
                          <img src={p.image} alt="" width={48} height={48} loading="lazy" />
                          <div>
                            <span className="admin-table__name" title={p.title}>
                              {p.title}
                            </span>
                            <small>
                              {p.brand && `${p.brand} · `}
                              {categories.find((c) => c.slug === p.category)?.name ?? p.category}
                            </small>
                          </div>
                        </div>
                      </td>
                      <td data-label="Price">
                        <strong>{formatPrice(p.price)}</strong>
                        {p.oldPrice ? <small className="seller-table__old">{formatPrice(p.oldPrice)}</small> : null}
                      </td>
                      <td data-label="Stock">
                        <StockChip stock={p.stock} threshold={p.lowStockThreshold ?? 5} />
                      </td>
                      <td data-label="Sold">{p.sold}</td>
                      <td data-label="Status">
                        {p.moderation && p.moderation.status !== 'approved' ? (
                          <Link to={`/seller/products/${p.id}/edit`} state={{ list: listAddress }} className="mod-seller-chip" title={p.moderation.message}>
                            <ModerationStatusBadge status={p.moderation.status} />
                          </Link>
                        ) : p.status === 'draft' || p.status === 'archived' ? (
                          <span className="live-chip live-chip--hidden" title="Taken off sale by ShopSphere. Contact support to put it back.">
                            <EyeOff size={13} aria-hidden="true" /> {p.status === 'draft' ? 'Draft' : 'Archived'}
                          </span>
                        ) : p.isActive ? (
                          <Link to={`/product/${p.id}`} className="live-chip">
                            <span aria-hidden="true" /> Live
                          </Link>
                        ) : (
                          <span className="live-chip live-chip--hidden">
                            <EyeOff size={13} aria-hidden="true" /> Hidden
                          </span>
                        )}
                      </td>
                      <td className="admin-table__actions">
                        {approved ? (
                          <>
                            <Link to={`/seller/products/${p.id}/edit`} state={{ list: listAddress }} className="btn btn--ghost btn--sm" aria-label={`Edit ${p.title}`}>
                              <Pencil size={14} aria-hidden="true" /> Edit
                            </Link>
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm admin-table__cancel"
                              onClick={() => setToDelete(p)}
                              aria-label={`Delete ${p.title}`}
                            >
                              <Trash2 size={14} aria-hidden="true" />
                            </button>
                          </>
                        ) : (
                          <small className="admin-table__final">Locked until approved</small>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="admin-pager">
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => show({ page: page - 1 })} disabled={page <= 1 || loading}>
                <ChevronLeft size={15} /> Previous
              </button>
              <span>
                Page {page} of {data.pages} · {data.total} product{data.total === 1 ? '' : 's'}
              </span>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => show({ page: page + 1 })} disabled={page >= data.pages || loading}>
                Next <ChevronRight size={15} />
              </button>
            </div>
          </>
        )}
      </AccountPanel>

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Delete this product?"
        message={`“${toDelete?.title ?? ''}” will be removed from the shop. Past orders keep their details. This can’t be undone.`}
        confirmLabel="Delete product"
        busy={deleting}
        onConfirm={onDelete}
        onCancel={() => setToDelete(null)}
      />
    </div>
  );
}
