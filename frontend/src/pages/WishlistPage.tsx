import { AlertCircle, Loader2, RefreshCw, ShoppingBag, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../api/client.ts';
import { wishlistApi } from '../api/wishlistApi.ts';
import AccountPanel, { EmptyState } from '../components/account/AccountPanel.tsx';
import ConfirmDialog from '../components/common/ConfirmDialog.tsx';
import Pagination from '../components/common/Pagination.tsx';
import ProductGrid from '../components/product/ProductGrid.jsx';
import WishlistEmptyState from '../components/wishlist/WishlistEmptyState.tsx';
import WishlistProductCard, { STATUS_LABELS } from '../components/wishlist/WishlistProductCard.tsx';
import WishlistSortDropdown, { WISHLIST_SORTS } from '../components/wishlist/WishlistSortDropdown.tsx';
import { useNotifications } from '../context/NotificationContext.tsx';
import { useShop } from '../context/ShopContext.tsx';
import { useWishlist } from '../context/WishlistContext.tsx';
import type { WishlistItem, WishlistPageData } from '../types/wishlist.ts';
import { readApiError } from '../utils/accountValidation.ts';

const PAGE_SIZE = 12;

// /wishlist: the saved products, sorted and paged by the server. The sort option and the page are
// in the address, so Back, a reload and the page links keep them.
export default function WishlistPage() {
  const { count, ready, isSaved, version, clear } = useWishlist();
  const { cart, addToCart, notify, setCartOpen } = useShop();
  const { arrivals } = useNotifications();
  const [params, setParams] = useSearchParams();
  const sort = WISHLIST_SORTS.find((s) => s.value === params.get('sort')) ?? WISHLIST_SORTS[0];
  const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);

  const [data, setData] = useState<WishlistPageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState<ReadonlySet<string>>(new Set());
  const [addingAll, setAddingAll] = useState(false);
  /** Products "Add all to cart" had to leave out, and why. */
  const [leftOut, setLeftOut] = useState<{ id: string; title: string; reason: string }[]>([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.title = 'My Wishlist | ShopSphere';
    return () => {
      document.title = 'ShopSphere | Online Shopping in Bangladesh';
    };
  }, []);

  // `version`: something was saved or removed, so the page is filled up again. `arrivals`: a notification came in,
  // maybe about a price or stock on this page.
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    wishlistApi
      .list({ ...sort.query, page, limit: PAGE_SIZE })
      .then((res) => !cancelled && setData(res))
      .catch((err) => !cancelled && setError(readApiError(err).message))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [sort, page, version, attempt, arrivals]);

  const go = (changes: { sort?: string; page?: number }, replace = false) => {
    const next = new URLSearchParams(params);
    if (changes.sort !== undefined) {
      if (changes.sort) next.set('sort', changes.sort);
      else next.delete('sort');
    }
    if ((changes.page ?? 1) > 1) next.set('page', String(changes.page));
    else next.delete('page');
    setParams(next, { replace });
  };

  // The last product of the last page was removed: show the page before it.
  useEffect(() => {
    if (data && !loading && data.total > 0 && page > data.pages) go({ page: data.pages }, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, loading, page]);

  // Another page: start at its top, not down by the page numbers.
  const shownPage = useRef(page);
  useEffect(() => {
    if (shownPage.current !== page) top.current?.scrollIntoView({ block: 'start' });
    shownPage.current = page;
  }, [page]);

  const inCart = (id: string) => cart.find((i) => i.id === id)?.qty ?? 0;

  /** Looks at the product as it is now, not as it was when the page loaded. */
  const addOne = async (item: WishlistItem) => {
    const { id, title } = item.product;
    if (adding.has(id)) return;
    setAdding((s) => new Set(s).add(id));
    const sorry = (message: string) => notify(message, { title: 'Not added to the cart', variant: 'warning' });
    try {
      const product = await api.getProduct(id);
      if (product.availability && product.availability !== 'available') sorry(`“${title}”: ${STATUS_LABELS[product.availability].toLowerCase()}.`);
      else if (product.stock <= 0) sorry(`“${title}” is out of stock right now.`);
      else if (inCart(id) >= product.stock) sorry(`Your cart already has all ${product.stock} of “${title}” we have in stock.`);
      else {
        addToCart(product);
        notify(`“${title}” is in your cart. It stays in your wishlist too.`, { title: 'Added to cart' });
      }
    } catch (err) {
      sorry(err instanceof ApiError && err.status === 404 ? `“${title}” is no longer available.` : readApiError(err).message);
    } finally {
      setAdding((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }
  };

  /** Every page of the wishlist, each product checked on its own. */
  const addAll = async () => {
    setAddingAll(true);
    setLeftOut([]);
    try {
      const items: WishlistItem[] = [];
      for (let p = 1, pages = 1; p <= pages; p++) {
        const res = await wishlistApi.list({ page: p, limit: 100 });
        items.push(...res.items);
        pages = res.pages;
      }
      const out: typeof leftOut = [];
      let added = 0;
      for (const item of items) {
        const { id, title } = item.product;
        if (item.status !== 'available') out.push({ id, title, reason: STATUS_LABELS[item.status] });
        else if (inCart(id)) out.push({ id, title, reason: 'Already in your cart' });
        else {
          addToCart(item.product);
          added += 1;
        }
      }
      setLeftOut(out);
      if (added) {
        notify(`${added} ${added === 1 ? 'product' : 'products'} added${out.length ? `; ${out.length} couldn’t be added` : ''}.`, { title: 'Added to cart' });
        if (!out.length) setCartOpen(true);
      } else notify('None of your saved products could be added. The reasons are listed above them.', { title: 'Nothing was added', variant: 'warning' });
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t add them to the cart', variant: 'error' });
    } finally {
      setAddingAll(false);
    }
  };

  const onClear = async () => {
    setClearing(true);
    try {
      await clear();
      setLeftOut([]);
      notify('Every product was removed from your wishlist.', { title: 'Wishlist cleared' });
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t clear your wishlist', variant: 'error' });
    } finally {
      setClearing(false);
      setConfirmClear(false);
    }
  };

  const total = ready ? count : (data?.total ?? 0);
  // A removed product leaves at once; if the server refuses, it comes back.
  const items = (data?.items ?? []).filter((i) => !ready || isSaved(i.product.id));
  const empty = data && !error && (total === 0 || data.total === 0) && !loading;
  const hrefFor = (p: number) => {
    const next = new URLSearchParams(params);
    if (p > 1) next.set('page', String(p));
    else next.delete('page');
    return `/wishlist${next.size ? `?${next}` : ''}`;
  };

  return (
    <AccountPanel
      className="wish-page"
      title="My Wishlist"
      description={total ? `${total} saved ${total === 1 ? 'product' : 'products'}` : 'Products you save for later.'}
      action={
        total > 0 && (
          <>
            <button type="button" className="btn btn--primary btn--sm" onClick={addAll} disabled={addingAll}>
              {addingAll ? <Loader2 size={15} className="spin" /> : <ShoppingBag size={15} aria-hidden="true" />} Add all to cart
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirmClear(true)}>
              <Trash2 size={15} aria-hidden="true" /> Clear
            </button>
          </>
        )
      }
    >
      <div ref={top} className="wish-page__top" />
      {empty ? (
        <WishlistEmptyState />
      ) : error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your wishlist"
          action={
            <button type="button" className="btn btn--ghost" onClick={() => setAttempt((a) => a + 1)}>
              <RefreshCw size={15} aria-hidden="true" /> Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : (
        <>
          <div className="wish-page__bar">
            <WishlistSortDropdown value={sort.value} onChange={(value) => go({ sort: value })} />
          </div>

          {leftOut.length > 0 && (
            <div className="wish-left" role="status">
              <div>
                <strong>Not added to the cart</strong>
                <ul>
                  {leftOut.map((p) => (
                    <li key={p.id}>
                      {p.title} <span>{p.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <button type="button" onClick={() => setLeftOut([])} aria-label="Dismiss">
                <X size={17} />
              </button>
            </div>
          )}

          {!data || (items.length === 0 && loading) ? (
            <ProductGrid products={[]} loading skeletons={Math.min(PAGE_SIZE, total || 6)} showAvailability />
          ) : (
            <div className={`product-grid wish-grid ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
              {items.map((item) => (
                <WishlistProductCard key={item.product.id} item={item} onAddToCart={addOne} adding={adding.has(item.product.id)} />
              ))}
            </div>
          )}

          {data && <Pagination page={page} pages={data.pages} hrefFor={hrefFor} />}
        </>
      )}

      <ConfirmDialog
        open={confirmClear}
        title="Clear your wishlist?"
        message={`All ${total} saved ${total === 1 ? 'product' : 'products'} will be removed. This can’t be undone.`}
        confirmLabel="Clear wishlist"
        busy={clearing}
        onConfirm={onClear}
        onCancel={() => !clearing && setConfirmClear(false)}
      />
    </AccountPanel>
  );
}
