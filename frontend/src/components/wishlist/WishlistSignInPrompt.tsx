import { Heart, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { WishProduct } from '../../context/WishlistContext.tsx';
import { guestWishlist } from '../../utils/guestWishlist.ts';
import { fixedImg } from '../../utils/image.js';

/**
 * Shown when a signed-out visitor presses a heart. The product is remembered: after signing in or
 * registering they are back on this page, with the product in their wishlist.
 */
export default function WishlistSignInPrompt({ product, onClose }: { product: WishProduct | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const location = useLocation();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (product && !dialog.open) dialog.showModal();
    if (!product && dialog.open) dialog.close();
  }, [product]);

  const leave = () => {
    if (product) guestWishlist.want(product);
    onClose();
  };

  return (
    <dialog
      ref={ref}
      className="confirm-dialog wish-prompt"
      aria-labelledby="wish-prompt-title"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      {product && (
        <div className="confirm-dialog__box">
          <button type="button" className="wish-prompt__close" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
          <span className="wish-prompt__photo" aria-hidden="true">
            {product.image && <img {...fixedImg(product.image, 96)} alt="" />}
            <span>
              <Heart size={16} fill="currentColor" />
            </span>
          </span>
          <h2 id="wish-prompt-title">Sign in to save this</h2>
          <p>
            “{product.title}” will be waiting in your wishlist, on every device you use. You’ll come straight back to this page.
          </p>
          <div className="wish-prompt__actions">
            <Link to="/login" state={{ from: location }} className="btn btn--primary" onClick={leave}>
              Sign in
            </Link>
            <Link to="/register" state={{ from: location }} className="btn btn--ghost" onClick={leave}>
              Create an account
            </Link>
          </div>
        </div>
      )}
    </dialog>
  );
}
