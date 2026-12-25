import { AlertCircle, Boxes, ChevronLeft, ChevronRight, ExternalLink, ImageOff, PackagePlus, Pencil, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { categoryApi } from '../../api/categoryApi.ts';
import { productAdminApi } from '../../api/productAdminApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import { StatusBadges, StockBadge } from '../../components/admin/products/ProductChips.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminProduct, AdminProductCounts, ProductStatus, StockStatus } from '../../types/adminProduct.ts';
import type { AdminCategory } from '../../types/category.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { optionLabel } from '../../utils/categories.ts';
import { formatPrice } from '../../utils/format.js';
import { fixedImg } from '../../utils/image.js';
import { formatDate } from '../../utils/orderStatus.ts';

const TABS: { value: 'all' | ProductStatus; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'draft', label: 'Drafts' },
  { value: 'archived', label: 'Archived' },
];

const STOCK: { value: 'all' | StockStatus; label: string }[] = [
  { value: 'all', label: 'Any stock' },
  { value: 'in_stock', label: 'In stock' },
  { value: 'low_stock', label: 'Low stock' },
  { value: 'out_of_stock', label: 'Out of stock' },
];

const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'name', label: 'Name A–Z' },
  { value: 'price_desc', label: 'Price: high to low' },
  { value: 'price_asc', label: 'Price: low to high' },
  { value: 'stock_asc', label: 'Stock: low to high' },
];

type Data = { products: AdminProduct[]; total: number; pages: number; counts: AdminProductCounts };

// /admin/products: every product in the store (drafts, archived and sellers' too), with
// search, filters, add / edit / delete. Filters live in the URL so Back keeps them.
export default function AdminProductsPage() {
  const { notify } = useShop();
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') as 'all' | ProductStatus) || 'all';
  const stock = (params.get('stock') as 'all' | StockStatus) || 'all';
  const category = params.get('category') || '';
  const sort = params.get('sort') || 'newest';
  const query = params.get('q') || '';
  const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);

  const [search, setSearch] = useState(query);
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toDelete, setToDelete] = useState<AdminProduct | null>(null);
  const [deleting, setDeleting] = useState(false);

  const setParam = (changes: Record<string, string | number>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v === '' || v === 'all' || (k === 'page' && v === 1) || (k === 'sort' && v === 'newest')) next.delete(k);
      else next.set(k, String(v));
    }
    if (!('page' in changes)) next.delete('page');
    setParams(next, { replace: true });
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setData(await productAdminApi.list({ status, stock, category, sort, search: query, page, limit: 10 }));
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, [status, stock, category, sort, query, page]);

  useEffect(() => {
    document.title = 'Products | ShopSphere admin';
    load();
  }, [load]);

  useEffect(() => {
    categoryApi
      .adminList()
      .then((res) => setCategories(res.categories))
      .catch(() => setCategories([]));
  }, []);

  useEffect(() => setSearch(query), [query]);

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    setParam({ q: search.trim() });
  };

  const onDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    try {
      await productAdminApi.remove(toDelete.id);
      notify(`“${toDelete.title}” and its photos were deleted.`, { title: 'Product deleted' });
      setToDelete(null);
      if (data && data.products.length === 1 && page > 1) setParam({ page: page - 1 });
      else load();
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t delete the product', variant: 'error' });
    } finally {
      setDeleting(false);
    }
  };

  const filtered = Boolean(query || stock !== 'all' || category);
  const addButton = (
    <Link to="/admin/products/new" className="btn btn--primary btn--sm">
      <PackagePlus size={16} aria-hidden="true" /> Add product
    </Link>
  );
  const categoryName = (slug: string) => categories.find((c) => c.slug === slug)?.name ?? slug;

  return (
    <AccountPanel title="Products" description="Every product in the store: add new ones, edit details, photos, prices and stock." action={addButton}>
      <div className="admin-filters" role="tablist" aria-label="Filter by status">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={status === t.value}
            className={status === t.value ? 'is-active' : ''}
            onClick={() => setParam({ status: t.value })}
          >
            {t.label}
            <span>{data?.counts[t.value] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="seller-toolbar admin-products-toolbar">
        <form className="seller-search" onSubmit={onSearch} role="search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            placeholder="Name, brand, SKU or tag"
            aria-label="Search products"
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
                setParam({ q: '' });
              }}
            >
              <X size={15} />
            </button>
          )}
        </form>
        <div className="admin-products-toolbar__selects">
          <select value={category} onChange={(e) => setParam({ category: e.target.value })} aria-label="Filter by category">
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c.slug} value={c.slug}>
                {optionLabel(c.name, c.level)}
              </option>
            ))}
          </select>
          <select value={stock} onChange={(e) => setParam({ stock: e.target.value })} aria-label="Filter by stock">
            {STOCK.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <select value={sort} onChange={(e) => setParam({ sort: e.target.value })} aria-label="Sort products">
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <button type="button" className="btn btn--ghost btn--sm" onClick={load} disabled={loading} aria-label="Refresh list" title="Refresh">
            <RefreshCw size={15} className={loading ? 'spin' : ''} aria-hidden="true" />
          </button>
        </div>
      </div>

      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load products"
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
        filtered || status !== 'all' ? (
          <EmptyState
            icon={<Search size={26} />}
            title="No matching products"
            action={
              <button type="button" className="btn btn--ghost" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
                Clear filters
              </button>
            }
          >
            Try another search, status or filter.
          </EmptyState>
        ) : (
          <EmptyState icon={<Boxes size={26} />} title="No products yet" action={addButton}>
            Add your first product: details, price, stock and a few photos.
          </EmptyState>
        )
      ) : (
        <>
          <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`}>
            <table className="admin-table seller-table admin-products-table">
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col">Price</th>
                  <th scope="col">Stock</th>
                  <th scope="col">Status</th>
                  <th scope="col">Updated</th>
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
                        {p.image ? (
                          <img {...fixedImg(p.image, 48)} alt="" width={48} height={48} loading="lazy" decoding="async" />
                        ) : (
                          <span className="admin-products-table__noimg" aria-label="No photo">
                            <ImageOff size={18} />
                          </span>
                        )}
                        <div>
                          <Link to={`/admin/products/${p.id}/edit`} className="admin-table__name" title={p.title}>
                            {p.title}
                          </Link>
                          <small>
                            {p.sku ? <code className="sku-code">{p.sku}</code> : <span className="admin-products-table__nosku">No SKU</span>}
                            <span>
                              {' '}
                              {p.brand && `· ${p.brand} `}· {categoryName(p.category)}
                            </span>
                          </small>
                          {p.seller && <small className="admin-products-table__seller">Sold by {p.seller.shopName}</small>}
                        </div>
                      </div>
                    </td>
                    <td data-label="Price">
                      <strong>{formatPrice(p.price)}</strong>
                      {p.discountPrice ? (
                        <small className="admin-products-table__price">
                          <s>{formatPrice(p.regularPrice)}</s> {p.discount > 0 && <em>−{p.discount}%</em>}
                        </small>
                      ) : null}
                    </td>
                    <td data-label="Stock">
                      <StockBadge stock={p.stock} threshold={p.lowStockThreshold ?? 5} />
                      <small>{p.sold} sold</small>
                    </td>
                    <td data-label="Status">
                      <StatusBadges status={p.status ?? 'active'} visibility={p.visibility} featured={p.isFeatured} />
                      {p.isActive === false && <small className="admin-products-table__seller">Seller not approved</small>}
                    </td>
                    <td data-label="Updated">
                      <span className="admin-products-table__date">{formatDate(p.updatedAt)}</span>
                    </td>
                    <td className="admin-table__actions">
                      {p.status === 'active' && p.isActive !== false && (
                        <Link to={`/product/${p.id}`} className="btn btn--ghost btn--sm" aria-label={`View ${p.title} in the shop`} title="View in shop">
                          <ExternalLink size={14} aria-hidden="true" />
                        </Link>
                      )}
                      <Link to={`/admin/products/${p.id}/edit`} className="btn btn--ghost btn--sm">
                        <Pencil size={14} aria-hidden="true" /> Edit
                      </Link>
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm admin-table__cancel"
                        onClick={() => setToDelete(p)}
                        aria-label={`Delete ${p.title}`}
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

          <div className="admin-pager">
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setParam({ page: page - 1 })} disabled={page <= 1 || loading}>
              <ChevronLeft size={15} /> Previous
            </button>
            <span>
              Page {page} of {data.pages} · {data.total} product{data.total === 1 ? '' : 's'}
            </span>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setParam({ page: page + 1 })} disabled={page >= data.pages || loading}>
              Next <ChevronRight size={15} />
            </button>
          </div>
        </>
      )}

      <ConfirmDialog
        open={Boolean(toDelete)}
        title="Delete this product?"
        message={`“${toDelete?.title ?? ''}” will be removed from the store, and its photos deleted from storage (photos that past orders show are kept). Past orders keep their details. This can’t be undone. To hide it instead, set its status to Archived.`}
        confirmLabel="Delete product"
        busy={deleting}
        onConfirm={onDelete}
        onCancel={() => !deleting && setToDelete(null)}
      />
    </AccountPanel>
  );
}
