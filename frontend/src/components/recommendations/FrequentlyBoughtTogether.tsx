import { AlertCircle, Check, Plus, ShoppingBag } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { recommendationApi } from '../../api/recommendationApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { Product } from '../../types/catalog.ts';
import type { FrequentlyBoughtTogether as Together } from '../../types/recommendation.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { notOrderable } from '../../utils/availability.ts';
import { formatPrice } from '../../utils/format.js';
import { fluidImg } from '../../utils/image.js';
import { productPath } from '../../utils/productShare.ts';

const LOW_STOCK = 10;

interface Row {
  product: Product;
  /** Why it is suggested; none for the product being viewed. */
  reason?: string;
  isCurrent: boolean;
}

const canBuy = (p: Product) => p.stock > 0 && notOrderable(p) === null;
const availabilityOf = (p: Product) =>
  notOrderable(p) ?? (p.stock <= 0 ? 'Out of stock' : p.stock <= LOW_STOCK ? `Only ${p.stock} left` : 'In stock');

const HEADINGS: Record<Together['basis'], { title: string; note: string }> = {
  history: { title: 'Frequently Bought Together', note: 'Customers who bought this product also bought these in the same order.' },
  mixed: { title: 'Frequently Bought Together', note: 'From customers’ orders, plus related products that go with it.' },
  related: { title: 'Goes Well Together', note: 'Related products that go with this one. There aren’t enough orders yet to show what is bought together.' },
};

/**
 * The product and its companions, each with a checkbox, a running total and one button that puts the chosen
 * ones in the cart. Prices and stock are checked with the server first; the total never includes a made-up
 * bundle discount, only the products' own discounts.
 */
export default function FrequentlyBoughtTogether({ data }: { data: Together }) {
  const { addItemsToCart, setCartOpen } = useShop();
  // The latest from the server after a check (price, stock), by product id.
  const [fresh, setFresh] = useState<Record<string, Product>>({});
  const [unavailable, setUnavailable] = useState<Record<string, string>>({});
  const rows: Row[] = useMemo(
    () => [
      { product: fresh[data.product.id] ?? data.product, isCurrent: true },
      ...data.items.map((i) => ({ product: fresh[i.product.id] ?? i.product, reason: i.reason, isCurrent: false })),
    ],
    [data, fresh],
  );
  const buyable = (p: Product) => canBuy(p) && !unavailable[p.id];
  // Everything that can be bought is chosen to begin with.
  const [selected, setSelected] = useState<Set<string>>(() => new Set(rows.filter((r) => buyable(r.product)).map((r) => r.product.id)));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const [justAdded, setJustAdded] = useState(false);

  if (data.items.length === 0) return null;

  const chosen = rows.filter((r) => selected.has(r.product.id) && buyable(r.product));
  const total = chosen.reduce((sum, r) => sum + r.product.price, 0);
  const savings = chosen.reduce((sum, r) => sum + (r.product.oldPrice && r.product.oldPrice > r.product.price ? r.product.oldPrice - r.product.price : 0), 0);
  const heading = HEADINGS[data.basis];

  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const addSelected = async () => {
    if (!chosen.length) return;
    setBusy(true);
    setNotice(null);
    try {
      // Prices and stock from the database, never from this page.
      const { items } = await recommendationApi.cartCheck(chosen.map((r) => r.product.id));
      const now: Record<string, Product> = {};
      const problems: Record<string, string> = {};
      for (const item of items) {
        if (item.product) now[item.productId] = item.product;
        if (!item.orderable) problems[item.productId] = item.problem ?? 'Not available';
      }
      setFresh((f) => ({ ...f, ...now }));
      setUnavailable((u) => ({ ...u, ...problems }));
      const ok = items.filter((i) => i.orderable && i.product).map((i) => i.product as Product);
      const changed = ok.filter((p) => p.price !== rows.find((r) => r.product.id === p.id)?.product.price);

      if (ok.length) {
        addItemsToCart(ok);
        setJustAdded(true);
        setTimeout(() => setJustAdded(false), 2000);
      }
      const titleOf = (id: string) => rows.find((r) => r.product.id === id)?.product.title ?? 'A product';
      const messages = [
        ...Object.entries(problems).map(([id, why]) => `${titleOf(id)}: ${why}. It wasn’t added.`),
        ...changed.map((p) => `${p.title} is now ${formatPrice(p.price)}.`),
      ];
      if (messages.length) setNotice({ tone: Object.keys(problems).length ? 'error' : 'info', text: messages.join(' ') });
      if (Object.keys(problems).length) setSelected((s) => new Set([...s].filter((id) => !problems[id])));
    } catch (err) {
      setNotice({ tone: 'error', text: readApiError(err).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="fbt" aria-labelledby="fbt-title">
      <div className="fbt__head">
        <h2 id="fbt-title">{heading.title}</h2>
        <p>{heading.note}</p>
      </div>

      <div className="fbt__body">
        <ol className="fbt__items">
          {rows.map((r, i) => {
            const p = r.product;
            const ok = buyable(p);
            const checked = ok && selected.has(p.id);
            const onSale = Boolean(p.oldPrice && p.oldPrice > p.price);
            const status = unavailable[p.id] ?? availabilityOf(p);
            return (
              <li key={p.id} className={`fbt__item ${checked ? 'is-selected' : ''} ${ok ? '' : 'is-unavailable'}`}>
                {i > 0 && (
                  <span className="fbt__plus" aria-hidden="true">
                    <Plus size={18} />
                  </span>
                )}
                <div className="fbt__card">
                  <label className="fbt__check">
                    <input type="checkbox" checked={checked} disabled={!ok || busy} onChange={() => toggle(p.id)} aria-describedby={`fbt-status-${p.id}`} />
                    <span className="sr-only">{`Include ${p.title}`}</span>
                  </label>
                  <Link to={productPath(p)} className="fbt__image" tabIndex={-1} aria-hidden="true">
                    <img {...fluidImg(p.image, [120, 200, 300], '(max-width: 640px) 72px, 160px')} alt="" loading="lazy" decoding="async" />
                    {onSale && p.discount > 0 && <span className="fbt__off">-{p.discount}%</span>}
                  </Link>
                  <div className="fbt__info">
                    {r.isCurrent ? <span className="fbt__this">This item</span> : r.reason && (
                      <span className="fbt__reason" title={r.reason}>
                        {r.reason}
                      </span>
                    )}
                    {r.isCurrent ? (
                      <strong className="fbt__name">{p.title}</strong>
                    ) : (
                      <Link to={productPath(p)} className="fbt__name">
                        {p.title}
                      </Link>
                    )}
                    <span className="fbt__price">
                      <strong>{formatPrice(p.price)}</strong>
                      {onSale && <del>{formatPrice(p.oldPrice)}</del>}
                    </span>
                    <span id={`fbt-status-${p.id}`} className={`fbt__stock ${ok ? (p.stock <= LOW_STOCK ? 'is-low' : 'is-in') : 'is-out'}`}>
                      {status}
                    </span>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>

        <aside className="fbt__summary" aria-live="polite">
          <span className="fbt__count">
            {chosen.length} of {rows.length} items selected
          </span>
          <div className="fbt__total">
            <span>Total price</span>
            <strong>{formatPrice(total)}</strong>
          </div>
          {savings > 0 && <p className="fbt__savings">Includes {formatPrice(savings)} off from the products’ own discounts</p>}
          <button type="button" className={`btn btn--primary fbt__add ${justAdded ? 'is-added' : ''}`} onClick={addSelected} disabled={!chosen.length || busy}>
            {justAdded ? <Check size={17} /> : <ShoppingBag size={17} />}
            {busy ? 'Checking stock…' : justAdded ? 'Added to cart' : chosen.length > 1 ? `Add ${chosen.length} selected items to cart` : chosen.length ? 'Add selected item to cart' : 'Select items to add'}
          </button>
          {justAdded && (
            <button type="button" className="btn btn--ghost btn--sm fbt__view" onClick={() => setCartOpen(true)}>
              View cart
            </button>
          )}
          {notice && (
            <p className={`fbt__notice is-${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
              <AlertCircle size={15} aria-hidden="true" /> {notice.text}
            </p>
          )}
        </aside>
      </div>
    </section>
  );
}
