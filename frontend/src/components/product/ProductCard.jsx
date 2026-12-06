import { Heart } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useShop } from '../../context/ShopContext.jsx';
import { formatPrice } from '../../utils/format.js';
import { fluidImg } from '../../utils/image.js';

// Card width: half the screen on phones, a third on tablets, ~260px on desktop.
const CARD_SIZES = '(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 260px';
import Rating from './Rating.jsx';

export default function ProductCard({ product, showStock = false }) {
  const { addToCart, isWishlisted, toggleWishlist } = useShop();
  const liked = isWishlisted(product.id);
  const url = `/product/${product.id}`;
  const soldPct = Math.min(100, Math.round((product.sold / (product.sold + product.stock || 1)) * 100));

  return (
    <article className="product-card">
      <div className="product-card__media">
        <Link to={url} className="product-card__image" tabIndex={-1} aria-hidden="true">
          <img
            {...fluidImg(product.image, [200, 300, 400, 600], CARD_SIZES)}
            alt=""
            loading="lazy"
            decoding="async"
          />
        </Link>

        <div className="product-card__badges">
          {product.discount > 0 && <span className="tag tag--sale">-{product.discount}%</span>}
          {product.isNewArrival && <span className="tag tag--new">New</span>}
          {product.isBestSeller && <span className="tag tag--hot">Best Seller</span>}
        </div>

        <div className="product-card__actions">
          <button
            className={liked ? 'is-active' : ''}
            onClick={() => toggleWishlist(product)}
            aria-label={liked ? 'Remove from wishlist' : 'Add to wishlist'}
            title="Wishlist"
          >
            <Heart size={18} fill={liked ? 'currentColor' : 'none'} />
          </button>
        </div>

        <button className="product-card__add" onClick={() => addToCart(product)}>
          Add to cart
        </button>
      </div>

      <div className="product-card__body">
        <span className="product-card__brand">{product.brand}</span>
        <h3 className="product-card__title" title={product.title}>
          <Link to={url}>{product.title}</Link>
        </h3>
        <Rating value={product.rating} count={product.reviews} />
        <div className="product-card__price">
          <strong>{formatPrice(product.price)}</strong>
          {product.oldPrice > product.price && <del>{formatPrice(product.oldPrice)}</del>}
        </div>
        <Link to={url} className="product-card__details">
          View details
        </Link>

        {showStock && (
          <div className="stock">
            <div className="progress progress--accent">
              <span style={{ width: `${soldPct}%` }} />
            </div>
            <div className="stock__text">
              <span>
                Sold: <strong>{product.sold}</strong>
              </span>
              <span>
                Available: <strong>{product.stock}</strong>
              </span>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
