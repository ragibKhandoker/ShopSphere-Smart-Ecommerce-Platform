import { Eye, Heart, ShoppingCart } from 'lucide-react';
import { useShop } from '../../context/ShopContext.jsx';
import { formatPrice } from '../../utils/format.js';
import Rating from './Rating.jsx';

export default function ProductCard({ product, showStock = false }) {
  const { addToCart, isWishlisted, toggleWishlist, notify } = useShop();
  const liked = isWishlisted(product.id);
  const soldPct = Math.min(100, Math.round((product.sold / (product.sold + product.stock || 1)) * 100));

  return (
    <article className="product-card">
      <div className="product-card__media">
        <img src={product.image} alt={product.title} loading="lazy" />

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
          <button onClick={() => notify('Quick view is coming soon!')} aria-label="Quick view" title="Quick view">
            <Eye size={18} />
          </button>
        </div>

        <button className="product-card__add" onClick={() => addToCart(product)}>
          <ShoppingCart size={17} /> Add to Cart
        </button>
      </div>

      <div className="product-card__body">
        <span className="product-card__brand">{product.brand}</span>
        <h3 className="product-card__title" title={product.title}>
          {product.title}
        </h3>
        <Rating value={product.rating} count={product.reviews} />
        <div className="product-card__price">
          <strong>{formatPrice(product.price)}</strong>
          {product.oldPrice > product.price && <del>{formatPrice(product.oldPrice)}</del>}
        </div>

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
