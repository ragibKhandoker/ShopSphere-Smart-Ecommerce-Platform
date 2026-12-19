import { CalendarDays, ImageOff, Loader2, ShoppingBag, Trash2 } from 'lucide-react';
import { useWishlist } from '../../context/WishlistContext.tsx';
import type { WishlistItem, WishlistItemStatus } from '../../types/wishlist.ts';
import { fixedImg } from '../../utils/image.js';
import { formatDate } from '../../utils/orderStatus.ts';
import SavedProductAlerts from '../alerts/SavedProductAlerts.tsx';
import ProductCard from '../product/ProductCard.tsx';
import NotifyMeButton from '../stock/NotifyMeButton.tsx';

interface WishlistProductCardProps {
  item: WishlistItem;
  onAddToCart: (item: WishlistItem) => void;
  /** Its stock is being checked before it goes into the cart. */
  adding: boolean;
}

/** Why a product can't go into the cart. */
export const STATUS_LABELS: Record<Exclude<WishlistItemStatus, 'available'>, string> = {
  out_of_stock: 'Out of stock',
  coming_soon: 'Coming soon',
  discontinued: 'Discontinued',
  unavailable: 'No longer available',
};

/** A saved product: the shop's own card, plus when it was saved, "Add to cart" and "Remove". */
export default function WishlistProductCard({ item, onAddToCart, adding }: WishlistProductCardProps) {
  const { toggle, isPending } = useWishlist();
  const { product, status } = item;

  const footer = (
    <div className="wish-card__footer">
      <p className="wish-card__date">
        <CalendarDays size={13} aria-hidden="true" /> Saved {formatDate(item.addedAt)}
      </p>
      <div>
        {status === 'out_of_stock' ? (
          <NotifyMeButton product={product} className="btn btn--primary btn--sm" iconSize={15} compact />
        ) : (
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => onAddToCart(item)}
            disabled={status !== 'available' || adding}
            aria-label={status === 'available' ? `Add ${product.title} to cart` : `${product.title}: ${STATUS_LABELS[status]}`}
          >
            {status === 'available' ? (
              <>
                {adding ? <Loader2 size={15} className="spin" /> : <ShoppingBag size={15} aria-hidden="true" />} Add to cart
              </>
            ) : (
              STATUS_LABELS[status]
            )}
          </button>
        )}
        <button
          type="button"
          className="wish-card__remove"
          onClick={() => toggle(product)}
          disabled={isPending(product.id)}
          aria-label={`Remove ${product.title} from wishlist`}
          title="Remove"
        >
          <Trash2 size={17} />
        </button>
      </div>
    </div>
  );

  // Taken off sale: there is no page or price to show any more.
  if (item.status === 'unavailable') {
    return (
      <article className="product-card wish-card--off">
        <div className="product-card__media">
          {product.image ? (
            <img {...fixedImg(product.image, 300)} alt="" loading="lazy" decoding="async" />
          ) : (
            <span className="wish-card__noimg" aria-hidden="true">
              <ImageOff size={26} />
            </span>
          )}
        </div>
        <div className="product-card__body">
          <span className="product-card__brand">{product.brand}</span>
          <h3 className="product-card__title" title={product.title}>
            {product.title}
          </h3>
          <p className="wish-card__note">The shop has taken this product off sale. We’ll keep it here in case it returns.</p>
          {footer}
        </div>
      </article>
    );
  }

  // "Only 3 Left!" says what the availability line would.
  const left = item.lowStock ? item.product.stock : null;
  return (
    <ProductCard
      product={item.product}
      showAvailability={left === null}
      extra={<SavedProductAlerts price={item.product.price} priceDrop={item.priceDrop} left={left} />}
      footer={footer}
    />
  );
}
