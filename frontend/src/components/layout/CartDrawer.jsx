import { Minus, Plus, Trash2, X } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useNotifications } from '../../context/NotificationContext.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import useCartPrices, { dropSince, maxQtyOf } from '../../hooks/useCartPrices.ts';
import { formatPrice } from '../../utils/format.js';
import { fixedImg } from '../../utils/image.js';
import SavedProductAlerts from '../alerts/SavedProductAlerts.tsx';

const FREE_SHIPPING_MIN = 999;

const NOT_SOLD = { out_of_stock: 'Out of stock right now.', coming_soon: 'Not for sale yet.', discontinued: 'No longer sold.' };

/** Why a line can't be ordered as it is, or '' when it can. The server refuses it as well. */
const problemOf = (item, line, gone) => {
  if (gone) return 'No longer available. Please remove it.';
  if (!line) return '';
  if (line.status !== 'available') return `${NOT_SOLD[line.status]} Please remove it to check out.`;
  if (item.qty > line.stock) return `Only ${line.stock} left. Please lower the quantity.`;
  return item.qty > maxQtyOf(line) ? `You can order up to ${maxQtyOf(line)}. Please lower the quantity.` : '';
};

export default function CartDrawer() {
  const { cart, cartCount, subtotal, cartOpen, setCartOpen, updateQty, removeFromCart } = useShop();
  const navigate = useNavigate();
  // Asked when the cart opens, and again when a notification (a price drop, say) arrives while it is open.
  const { arrivals } = useNotifications();
  const { lines, gone } = useCartPrices(cartOpen, arrivals);

  useEffect(() => {
    if (!cartOpen) return;
    const onKey = (e) => e.key === 'Escape' && setCartOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [cartOpen, setCartOpen]);

  const remaining = Math.max(0, FREE_SHIPPING_MIN - subtotal);
  const progress = Math.min(100, (subtotal / FREE_SHIPPING_MIN) * 100);

  return (
    <>
      <div className={`drawer-overlay ${cartOpen ? 'is-open' : ''}`} onClick={() => setCartOpen(false)} />
      <aside className={`cart-drawer ${cartOpen ? 'is-open' : ''}`} aria-hidden={!cartOpen} aria-label="Shopping cart">
        <div className="cart-drawer__head">
          <h3>
            Shopping Cart <span>({cartCount})</span>
          </h3>
          <button onClick={() => setCartOpen(false)} aria-label="Close cart">
            <X size={22} />
          </button>
        </div>

        {cart.length === 0 ? (
          <div className="cart-drawer__empty" data-tour="cart-empty">
            <p>Your cart is empty</p>
            <small>Items you add will show up here.</small>
            <button className="btn btn--primary" onClick={() => setCartOpen(false)}>
              Continue Shopping
            </button>
          </div>
        ) : (
          <>
            <div className="cart-drawer__shipping">
              {remaining > 0 ? (
                <p>
                  Add <strong>{formatPrice(remaining)}</strong> more for <strong>free delivery</strong>
                </p>
              ) : (
                <p>
                  You’ve got <strong>free delivery</strong> on this order
                </p>
              )}
              <div className="progress">
                <span style={{ width: `${progress}%` }} />
              </div>
            </div>

            <ul className="cart-drawer__items">
              {cart.map((item) => {
                const line = lines.get(item.id);
                const off = gone.has(item.id);
                const problem = problemOf(item, line, off);
                return (
                  <li key={item.id} className={`cart-item ${off || (line && line.status !== 'available') ? 'is-off' : ''}`}>
                    <img {...fixedImg(item.image, 80)} alt={item.title} loading="lazy" decoding="async" />
                    <div className="cart-item__info">
                      <span className="cart-item__brand">{item.brand}</span>
                      <p className="cart-item__title">
                        {off ? (
                          item.title
                        ) : (
                          <Link to={`/product/${item.id}`} onClick={() => setCartOpen(false)}>
                            {item.title}
                          </Link>
                        )}
                      </p>
                      <SavedProductAlerts price={item.price} priceDrop={dropSince(line, item.addedAt)} left={line?.lowStock ? line.stock : null} />
                      <div className="cart-item__row">
                        <div className="qty">
                          <button onClick={() => updateQty(item.id, item.qty - 1)} aria-label="Decrease">
                            <Minus size={14} />
                          </button>
                          <span>{item.qty}</span>
                          <button onClick={() => updateQty(item.id, item.qty + 1)} disabled={off || item.qty >= maxQtyOf(line)} aria-label="Increase">
                            <Plus size={14} />
                          </button>
                        </div>
                        <strong>{formatPrice(item.price * item.qty)}</strong>
                      </div>
                      {problem && (
                        <p className="cart-item__problem" role="status">
                          {problem}
                        </p>
                      )}
                    </div>
                    <button className="cart-item__remove" onClick={() => removeFromCart(item.id)} aria-label="Remove">
                      <Trash2 size={16} />
                    </button>
                  </li>
                );
              })}
            </ul>

            <div className="cart-drawer__foot">
              <div className="cart-drawer__total">
                <span>Subtotal</span>
                <strong>{formatPrice(subtotal)}</strong>
              </div>
              <p className="cart-drawer__note">Shipping and discounts calculated at checkout.</p>
              <button
                className="btn btn--primary btn--block"
                data-tour="checkout"
                onClick={() => {
                  // Signed-out shoppers are sent to log in first, then come back to checkout.
                  setCartOpen(false);
                  navigate('/checkout');
                }}
              >
                Proceed to Checkout
              </button>
              <button className="btn btn--ghost btn--block" onClick={() => setCartOpen(false)}>
                Continue Shopping
              </button>
            </div>
          </>
        )}
      </aside>
    </>
  );
}
