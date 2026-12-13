import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api/client.ts';
import ProductGrid from '../components/product/ProductGrid.jsx';
import { useCategories } from '../context/CategoryContext.tsx';
import useApi from '../hooks/useApi.js';

const DEALS = {
  flash: { label: 'Flash Deals', params: { flashSale: true } },
  new: { label: 'New Arrivals', params: { newArrival: true } },
  best: { label: 'Best Sellers', params: { bestSeller: true } },
};

const SORT_OPTIONS = [
  { value: '', label: 'Most reviewed' },
  { value: 'popular', label: 'Best selling' },
  { value: 'rating', label: 'Top rated' },
  { value: 'newest', label: 'Newest' },
  { value: 'price_asc', label: 'Price: Low to High' },
  { value: 'price_desc', label: 'Price: High to Low' },
];

export default function ShopPage() {
  const { categories } = useCategories();
  const [params, setParams] = useSearchParams();

  const q = params.get('q') || '';
  const category = params.get('category') || '';
  const deal = DEALS[params.get('deal')];
  // An old or mistyped link: the default order, rather than an error.
  const wanted = params.get('sort') || '';
  const sort = SORT_OPTIONS.some((o) => o.value === wanted) ? wanted : '';

  const { data, loading, error } = useApi(
    () => api.getProducts({ search: q, category, sort, limit: 60, ...(deal?.params || {}) }),
    [params.toString()],
  );

  const setParam = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  };

  const current = categories.find((c) => c.slug === category);
  const categoryName = current?.name;
  // The main categories, opened up along the chosen one's path.
  const listed = categories.filter((c) => {
    if (c.level === 1) return true;
    const parentPath = c.path.slice(0, c.path.lastIndexOf('/'));
    return Boolean(current) && (current.path === parentPath || current.path.startsWith(`${parentPath}/`));
  });
  const heading = q ? `Search results for “${q}”` : deal?.label || categoryName || 'All Products';

  return (
    <div className="container shop">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <span aria-hidden="true">/</span>
        <Link to="/shop">Shop</Link>
        {(categoryName || deal) && (
          <>
            <span aria-hidden="true">/</span>
            <span>{categoryName || deal.label}</span>
          </>
        )}
      </nav>

      <div className="shop__layout">
        <aside className="shop__sidebar">
          <h4>Categories</h4>
          <ul>
            <li>
              <button className={!category ? 'is-active' : ''} onClick={() => setParam('category', '')}>
                All Categories
              </button>
            </li>
            {listed.map((c) => (
              <li key={c.slug}>
                <button
                  className={category === c.slug ? 'is-active' : ''}
                  style={c.level > 1 ? { paddingLeft: 12 + (c.level - 1) * 14 } : undefined}
                  onClick={() => setParam('category', c.slug)}
                >
                  {c.name} <span>{c.productCount}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="shop__main">
          <div className="shop__toolbar">
            <div>
              <h1>{heading}</h1>
              <p>{loading ? 'Loading…' : `${data?.total ?? 0} products found`}</p>
            </div>
            <label className="shop__sort">
              Sort by
              <select value={sort} onChange={(e) => setParam('sort', e.target.value)}>
                {SORT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {error ? (
            <div className="empty-state empty-state--error">{error}</div>
          ) : (
            <ProductGrid
              products={data?.products}
              loading={loading}
              emptyText="No products match your search. Try a different keyword or category."
            />
          )}
        </section>
      </div>
    </div>
  );
}
