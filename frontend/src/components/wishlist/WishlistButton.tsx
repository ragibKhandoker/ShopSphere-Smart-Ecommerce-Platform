import { Heart } from 'lucide-react';
import { useWishlist, type WishProduct } from '../../context/WishlistContext.tsx';

interface WishlistButtonProps {
  product: WishProduct;
  /** The look: `product-card__wish` on cards, `pdp__wish` on the product page. */
  className: string;
  size?: number;
}

/** The heart: filled when the product is in the signed-in user's wishlist. Pressing it saves or removes it. */
export default function WishlistButton({ product, className, size = 17 }: WishlistButtonProps) {
  const { isSaved, isPending, toggle } = useWishlist();
  const saved = isSaved(product.id);
  const pending = isPending(product.id);
  return (
    <button
      type="button"
      className={`wish-btn ${className} ${saved ? 'is-active' : ''} ${pending ? 'is-pending' : ''}`}
      onClick={() => toggle(product)}
      aria-label={saved ? `Remove ${product.title} from wishlist` : `Save ${product.title} to wishlist`}
      aria-pressed={saved}
      aria-busy={pending}
      title={saved ? 'Remove from wishlist' : 'Save to wishlist'}
    >
      <Heart size={size} fill={saved ? 'currentColor' : 'none'} />
    </button>
  );
}
