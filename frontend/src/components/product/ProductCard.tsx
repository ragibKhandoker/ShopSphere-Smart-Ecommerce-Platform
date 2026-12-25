import { Check, ShoppingBag, Star, Zap } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useShop } from '../../context/ShopContext.tsx';
import type { Product } from '../../types/catalog.ts';
import { notOrderable } from '../../utils/availability.ts';
import type { CardBadge } from '../../utils/homepage.ts';
import { formatPrice } from '../../utils/format.js';
import { fluidImg } from '../../utils/image.js';
import { productPath } from '../../utils/productShare.ts';
import NotifyMeButton from '../stock/NotifyMeButton.tsx';
import WishlistButton from '../wishlist/WishlistButton.tsx';

// Card width: half the screen on phones, a third on tablets, ~260px on desktop.
const CARD_SIZES = '(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 260px';
const LOW_STOCK = 15;

interface ProductCardProps {
  product: Product;
  /** Flash deals: show how much has sold and how many are left. */
  showStock?: boolean;
  /** Category pages: a line saying whether it can be bought now. */
  showAvailability?: boolean;
  /** Wishlist: replaces "View details" and the add-to-cart bar on the photo. */
  footer?: ReactNode;
  /** Homepage shelves: the label on the photo instead of New / Best seller. */
  badge?: CardBadge | null;
  /** Homepage shelves: shown under the price, e.g. a flash deal's countdown. */
  extra?: ReactNode;
}

export default function ProductCard({ product, showStock = false, showAvailability = false, footer, badge, extra }: ProductCardProps) {
  const { addToCart } = useShop();
  const [added, setAdded] = useState(false);
  const addedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(addedTimer.current), []);

  // Add to cart, and show a short "Added" tick on the buttons.
  const onAdd = () => {
    if (!addToCart(product)) return;
    setAdded(true);
    clearTimeout(addedTimer.current);
    addedTimer.current = setTimeout(() => setAdded(false), 1600);
  };
  const blocked = notOrderable(product);
  const soldOut = product.stock === 0;
  const url = productPath(product);
  const onSale = Boolean(product.oldPrice && product.oldPrice > product.price);
  // Less than half a percent off shows no badge, instead of "-0%".
  const showOff = onSale && product.discount > 0;
  const soldPct = Math.min(100, Math.round((product.sold / (product.sold + product.stock || 1)) * 100));
  // One label at most, so the photo stays clean.
  // A running flash sale wins over every other label: its price is on the card.
  const flash = product.campaign && !product.campaign.soldOut ? product.campaign : null;
  const waitable = soldOut && !blocked;
  const label = waitable ? 'Out of stock' : flash ? 'Flash Sale' : badge !== undefined ? (badge?.label ?? null) : product.isNewArrival ? 'New' : product.isBestSeller ? 'Best seller' : null;
  const labelClass = waitable ? 'is-out' : flash ? 'is-flash' : badge ? `is-${badge.tone}` : label === 'New' ? 'is-new' : '';

  return (
    <article className="product-card">
      <div className="product-card__media">
        <Link to={url} className="product-card__image" tabIndex={-1} aria-hidden="true">
          <img {...fluidImg(product.image, [200, 300, 400, 600], CARD_SIZES)} alt="" loading="lazy" decoding="async" />
        </Link>

        {/* Discount and label sit on the photo, so the text below stays calm. */}
        {(showOff || label) && (
          <div className="product-card__tags">
            {showOff && <span className="product-card__off">-{product.discount}%</span>}
            {label && <span className={`product-card__label ${labelClass}`}>{label}</span>}
          </div>
        )}

        <WishlistButton product={product} className="product-card__wish" />

        {/* Add to cart on the photo: slides up on hover (always shown on touch screens). Sold out: "Notify me" instead. */}
        {!footer && waitable && <NotifyMeButton product={product} className="product-card__add" iconSize={16} compact />}
        {!footer && !waitable && (
          <button
            type="button"
            className={`product-card__add ${added ? 'is-added' : ''}`}
            onClick={onAdd}
            disabled={blocked !== null}
          >
            {added ? <Check size={16} /> : <ShoppingBag size={16} />}
            <span>{blocked ?? (added ? 'Added to cart' : 'Add to cart')}</span>
          </button>
        )}
      </div>

      <div className="product-card__body">
        <div className="product-card__meta">
          <span className="product-card__brand">{product.brand}</span>
          <span
            className="product-card__rating"
            aria-label={`Rated ${product.rating.toFixed(1)} out of 5 from ${product.reviews} reviews`}
          >
            <Star size={13} fill="currentColor" strokeWidth={0} aria-hidden="true" />
            <strong>{product.rating.toFixed(1)}</strong>
            <span>({product.reviews.toLocaleString('en-IN')})</span>
          </span>
        </div>

        <h3 className="product-card__title" title={product.title}>
          <Link to={url}>{product.title}</Link>
        </h3>

        <div className="product-card__price">
          <strong>{formatPrice(product.price)}</strong>
          {onSale && <del>{formatPrice(product.oldPrice)}</del>}
        </div>

        {product.campaign && (
          <p className={`product-card__campaign ${product.campaign.soldOut ? 'is-out' : ''}`}>
            <Zap size={12} fill="currentColor" aria-hidden="true" />
            <span>{product.campaign.soldOut ? 'Sale stock sold out' : product.campaign.remaining !== null ? `${product.campaign.remaining} left at this price` : product.campaign.name}</span>
          </p>
        )}

        {extra}

        {showAvailability && (
          <p className={`product-card__avail ${soldOut || blocked ? 'is-out' : product.stock <= LOW_STOCK ? 'is-low' : ''}`}>
            {blocked ?? (soldOut ? 'Out of stock' : product.stock <= LOW_STOCK ? `Only ${product.stock} left` : 'In stock')}
          </p>
        )}

        {showStock && (
          <div className="product-card__stock">
            <div className="product-card__stock-text">
              <span>
                <strong>{soldPct}%</strong> sold
              </span>
              <span className={product.stock <= LOW_STOCK ? 'is-low' : ''}>
                {product.stock > 0 ? `Only ${product.stock} left` : 'Sold out'}
              </span>
            </div>
            <div
              className="product-card__bar"
              role="progressbar"
              aria-valuenow={soldPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`${product.sold.toLocaleString('en-IN')} sold`}
            >
              <span style={{ width: `${soldPct}%` }} />
            </div>
          </div>
        )}

        {footer ?? (
          <div className="product-card__footer">
            <Link to={url} className="product-card__details">
              View details
            </Link>
          </div>
        )}
      </div>
    </article>
  );
}
