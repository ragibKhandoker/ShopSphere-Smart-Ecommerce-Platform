import { AlertCircle, BellRing, Boxes, Eye, ImageOff, PackageCheck, PackagePlus, RefreshCw, Search, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { sellerApi } from '../../../api/sellerApi.ts';
import type { InventoryAlertProduct, InventoryAlertSort, InventoryAlertSummary, InventoryAlertType } from '../../../types/inventoryAlert.ts';
import { readApiError } from '../../../utils/accountValidation.ts';
import { fixedImg } from '../../../utils/image.js';
import { relativeTime } from '../../../utils/notifications.ts';
import { formatDateTime } from '../../../utils/orderStatus.ts';
import { EmptyState } from '../../account/AccountPanel.tsx';
import Pager from '../../common/Pager.tsx';
import AlertTypeChip from './AlertTypeChip.tsx';
import type { StockEdit } from './StockDialog.tsx';

type Page = Awaited<ReturnType<typeof sellerApi.alertProducts>>;

interface RestockTableProps {
  summary: InventoryAlertSummary | null;
  /** Goes up when the stock may have changed: the list is loaded again. */
  version: number;
  /** An unapproved shop can look, but not change anything. */
  canEdit: boolean;
  onEdit: (product: InventoryAlertProduct, edit: StockEdit) => void;
}

const SORTS: [InventoryAlertSort, string][] = [
  ['stock', 'Lowest stock first'],
  ['recent', 'Last updated'],
  ['name', 'Name A–Z'],
];

// The products that are low or sold out right now, with what to do about them.
export default function RestockTable({ summary, version, canEdit, onEdit }: RestockTableProps) {
  const [type, setType] = useState<InventoryAlertType | 'all'>('all');
  const [sort, setSort] = useState<InventoryAlertSort>('stock');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  /** Only the answer to the latest question counts. */
  const asked = useRef(0);

  const load = useCallback(async () => {
    const mine = ++asked.current;
    setLoading(true);
    setError('');
    try {
      const res = await sellerApi.alertProducts({ type, sort, search: query, page, limit: 10 });
      if (asked.current !== mine) return;
      // The last one on this page was restocked: one page back.
      if (!res.products.length && page > 1) return setPage(Math.min(page - 1, res.pages));
      setData(res);
    } catch (err) {
      if (asked.current === mine) setError(readApiError(err).message);
    } finally {
      if (asked.current === mine) setLoading(false);
    }
  }, [type, sort, query, page]);

  useEffect(() => {
    load();
  }, [load, version]);

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    setPage(1);
    setQuery(search.trim());
  };
  const clearSearch = () => {
    setSearch('');
    setQuery('');
    setPage(1);
  };

  const filters: [InventoryAlertType | 'all', string, number | undefined][] = [
    ['all', 'All', summary?.needRestocking],
    ['low_stock', 'Low stock', summary?.lowStock],
    ['sold_out', 'Sold out', summary?.soldOut],
  ];

  return (
    <>
      <div className="seller-toolbar">
        <div className="admin-filters" role="tablist" aria-label="Filter by alert type">
          {filters.map(([value, label, count]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={type === value}
              className={type === value ? 'is-active' : ''}
              onClick={() => {
                setType(value);
                setPage(1);
              }}
            >
              {label} {count !== undefined && <span>{count}</span>}
            </button>
          ))}
        </div>
        <div className="inv-tools">
          <form className="seller-search" onSubmit={onSearch} role="search">
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              placeholder="Search name, brand or SKU"
              aria-label="Search products that need restocking"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={80}
            />
            {query && (
              <button type="button" className="seller-search__clear" aria-label="Clear search" onClick={clearSearch}>
                <X size={15} />
              </button>
            )}
          </form>
          <select
            className="inv-sort"
            aria-label="Sort by"
            value={sort}
            onChange={(e) => {
              setSort(e.target.value as InventoryAlertSort);
              setPage(1);
            }}
          >
            {SORTS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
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
        <div className="inv-skeleton" aria-busy="true" aria-label="Loading products">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className="skeleton" />
          ))}
        </div>
      ) : data.products.length === 0 ? (
        query ? (
          <EmptyState
            icon={<Search size={26} />}
            title="No matching products"
            action={
              <button type="button" className="btn btn--ghost" onClick={clearSearch}>
                Clear search
              </button>
            }
          >
            Nothing that needs restocking matches “{query}”.
          </EmptyState>
        ) : summary?.products === 0 ? (
          <EmptyState icon={<Boxes size={26} />} title="No products yet" action={canEdit ? <Link to="/seller/products/new" className="btn btn--primary">Add product</Link> : undefined}>
            Products you add are watched here from the first sale.
          </EmptyState>
        ) : (
          <EmptyState icon={<PackageCheck size={26} />} title={type === 'sold_out' ? 'Nothing is sold out' : type === 'low_stock' ? 'Nothing is running low' : 'Your stock looks healthy'}>
            {type === 'all' ? 'Every product is above its low-stock threshold. We’ll tell you when that changes.' : 'We’ll tell you when that changes.'}
          </EmptyState>
        )
      ) : (
        <>
          <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`}>
            <table className="admin-table seller-table inv-table">
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col">SKU</th>
                  <th scope="col">Stock</th>
                  <th scope="col">Threshold</th>
                  <th scope="col">Alert</th>
                  <th scope="col">Last updated</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.products.map((p) => (
                  <Row key={p.id} product={p} canEdit={canEdit} onEdit={onEdit} />
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={data.page} pages={data.pages} disabled={loading} onPage={setPage} />
        </>
      )}
    </>
  );
}

function Row({ product: p, canEdit, onEdit }: { product: InventoryAlertProduct } & Pick<RestockTableProps, 'canEdit' | 'onEdit'>) {
  const locked = canEdit ? undefined : 'Available once your shop is approved';
  return (
    <tr className={`inv-row inv-row--${p.alertType}`}>
      <td className="inv-table__product">
        <div className="seller-product">
          {p.image ? (
            <img {...fixedImg(p.image, 48)} alt="" width={48} height={48} loading="lazy" />
          ) : (
            <span className="inv-noimg" aria-hidden="true">
              <ImageOff size={18} />
            </span>
          )}
          <div>
            <Link to={`/seller/products/${p.id}/edit`} className="admin-table__name" title={p.title}>
              {p.title}
            </Link>
            {!p.isActive && <small>Hidden from the shop</small>}
          </div>
        </div>
      </td>
      <td data-label="SKU">
        <span className="inv-sku">{p.sku || '—'}</span>
      </td>
      <td data-label="Current stock">
        <strong className={`inv-stock inv-stock--${p.alertType}`}>{p.stock}</strong>
      </td>
      <td data-label="Low-stock threshold">
        <span>{p.lowStockThreshold}</span>
      </td>
      <td data-label="Alert">
        <AlertTypeChip type={p.alertType} />
      </td>
      <td data-label="Last updated">
        <time dateTime={p.updatedAt} title={formatDateTime(p.updatedAt)} className="inv-time">
          {relativeTime(p.updatedAt)}
        </time>
      </td>
      <td className="admin-table__actions">
        <div className="inv-actions">
          <button type="button" className="btn btn--primary btn--sm" onClick={() => onEdit(p, 'stock')} disabled={!canEdit} title={locked} aria-label={`Update stock of ${p.title}`}>
            <PackagePlus size={15} aria-hidden="true" /> Update stock
          </button>
          <button
            type="button"
            className="btn btn--ghost btn--sm inv-icon-btn"
            onClick={() => onEdit(p, 'threshold')}
            disabled={!canEdit}
            title={locked ?? 'Edit low-stock threshold'}
            aria-label={`Edit the low-stock threshold of ${p.title}`}
          >
            <BellRing size={15} aria-hidden="true" /> <span className="inv-icon-btn__label">Threshold</span>
          </button>
          <Link to={`/product/${p.id}`} className="btn btn--ghost btn--sm inv-icon-btn" title="View product" aria-label={`View ${p.title} in the shop`}>
            <Eye size={15} aria-hidden="true" /> <span className="inv-icon-btn__label">View</span>
          </Link>
        </div>
      </td>
    </tr>
  );
}
