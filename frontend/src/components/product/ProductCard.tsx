import { Check, Heart, ShoppingBag, Star } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useShop } from '../../context/ShopContext.tsx';
import type { Product } from '../../types/catalog.ts';
import { formatPrice } from '../../utils/format.js';
import { fluidImg } from '../../utils/image.js';

// Card width: half the screen on phones, a third on tablets, ~260px on desktop.
const CARD_SIZES = '(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 260px';
const LOW_STOCK = 15;

interface ProductCardProps {
  product: Product;
  /** Flash deals: show how much has sold and how many are left. */
  showStock?: boolean;
}

export default function ProductCard({ product, showStock = false }: ProductCardProps) {
  const { addToCart, isWishlisted, toggleWishlist } = useShop();
  const [added, setAdded] = useState(false);
  const addedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(addedTimer.current), []);

  // Add to cart, and show a short "Added" tick on the buttons.
  const onAdd = () => {
    addToCart(product);
    setAdded(true);
    clearTimeout(addedTimer.current);
    addedTimer.current = setTimeout(() => setAdded(false), 1600);
  };
  const soldOut = product.stock === 0;
  const liked = isWishlisted(product.id);
  const url = `/product/${product.id}`;
  const onSale = Boolean(product.oldPrice && product.oldPrice > product.price);
  const soldPct = Math.min(100, Math.round((product.sold / (product.sold + product.stock || 1)) * 100));
  // One label at most, so the photo stays clean.
  const label = product.isNewArrival ? 'New' : product.isBestSeller ? 'Best seller' : null;

  return (
    <article className="product-card">
      <div className="product-card__media">
        <Link to={url} className="product-card__image" tabIndex={-1} aria-hidden="true">
          <img {...fluidImg(product.image, [200, 300, 400, 600], CARD_SIZES)} alt="" loading="lazy" decoding="async" />
        </Link>

        {/* Discount and label sit on the photo, so the text below stays calm. */}
        {(onSale || label) && (
          <div className="product-card__tags">
            {onSale && <span className="product-card__off">-{product.discount}%</span>}
            {label && <span className={`product-card__label ${label === 'New' ? 'is-new' : ''}`}>{label}</span>}
          </div>
        )}

        <button
          type="button"
          className={`product-card__wish ${liked ? 'is-active' : ''}`}
          onClick={() => toggleWishlist(product)}
          aria-label={liked ? `Remove ${product.title} from wishlist` : `Save ${product.title} to wishlist`}
          aria-pressed={liked}
          title={liked ? 'Saved' : 'Save for later'}
        >
          <Heart size={17} fill={liked ? 'currentColor' : 'none'} />
        </button>

        {/* Add to cart on the photo: slides up on hover (always shown on touch screens). */}
        <button
          type="button"
          className={`product-card__add ${added ? 'is-added' : ''}`}
          onClick={onAdd}
          disabled={soldOut}
        >
          {added ? <Check size={16} /> : <ShoppingBag size={16} />}
          <span>{soldOut ? 'Sold out' : added ? 'Added to cart' : 'Add to cart'}</span>
        </button>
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

        <div className="product-card__footer">
          <Link to={url} className="product-card__details">
            View details
          </Link>
        </div>
      </div>
    </article>
  );
}
