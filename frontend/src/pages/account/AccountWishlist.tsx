import { Heart, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../../api/client.js';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import useApi from '../../hooks/useApi.js';
import type { Product } from '../../types/catalog.ts';
import { formatPrice } from '../../utils/format.js';
import { fixedImg } from '../../utils/image.js';

// Saved products. The ids live in the shop context (this device); details come from the API.
export default function AccountWishlist() {
  const { wishlist, addToCart, toggleWishlist } = useShop();
  const key = wishlist.join(',');
  const { data, loading } = useApi(
    () => (wishlist.length ? api.getProducts({ ids: key, limit: wishlist.length }) : Promise.resolve({ products: [] })),
    [key],
  ) as { data: { products: Product[] } | null; loading: boolean };

  // Newest saved first.
  const products = (data?.products ?? []).slice().sort((a, b) => wishlist.indexOf(b.id) - wishlist.indexOf(a.id));

  return (
    <AccountPanel
      title="Wishlist"
      description={wishlist.length ? `${wishlist.length} saved ${wishlist.length === 1 ? 'item' : 'items'}` : 'Products you save for later.'}
    >
      {wishlist.length === 0 ? (
        <EmptyState
          icon={<Heart size={26} />}
          title="Your wishlist is empty"
          action={
            <Link to="/shop" className="btn btn--primary">
              Browse products
            </Link>
          }
        >
          Tap the heart on any product to keep it here for later.
        </EmptyState>
      ) : (
        <ul className="wish-list">
          {loading && !data
            ? wishlist.map((id) => (
                <li key={id} className="wish-item wish-item--skeleton">
                  <span className="skeleton" />
                </li>
              ))
            : products.map((p) => (
                <li key={p.id} className="wish-item">
                  <Link to={`/product/${p.id}`} className="wish-item__img">
                    <img {...fixedImg(p.image, 88)} alt="" loading="lazy" decoding="async" />
                  </Link>
                  <div className="wish-item__info">
                    <small>{p.brand}</small>
                    <Link to={`/product/${p.id}`} title={p.title}>
                      {p.title}
                    </Link>
                    <span className={`wish-item__stock ${p.stock > 0 ? '' : 'is-out'}`}>
                      {p.stock > 0 ? 'In stock' : 'Out of stock'}
                    </span>
                  </div>
                  <div className="wish-item__price">
                    <strong>{formatPrice(p.price)}</strong>
                    {p.oldPrice && p.oldPrice > p.price && <del>{formatPrice(p.oldPrice)}</del>}
                  </div>
                  <div className="wish-item__actions">
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      onClick={() => addToCart(p)}
                      disabled={p.stock <= 0}
                    >
                      Add to cart
                    </button>
                    <button
                      type="button"
                      className="wish-item__remove"
                      onClick={() => toggleWishlist(p)}
                      aria-label={`Remove ${p.title} from wishlist`}
                      title="Remove"
                    >
                      <Trash2 size={17} />
                    </button>
                  </div>
                </li>
              ))}
        </ul>
      )}
    </AccountPanel>
  );
}
