import { Minus, Plus, Trash2, X } from 'lucide-react';
import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useShop } from '../../context/ShopContext.tsx';
import { formatPrice } from '../../utils/format.js';
import { fixedImg } from '../../utils/image.js';

const FREE_SHIPPING_MIN = 999;

export default function CartDrawer() {
  const { cart, cartCount, subtotal, cartOpen, setCartOpen, updateQty, removeFromCart } = useShop();
  const navigate = useNavigate();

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
          <div className="cart-drawer__empty">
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
              {cart.map((item) => (
                <li key={item.id} className="cart-item">
                  <img {...fixedImg(item.image, 80)} alt={item.title} loading="lazy" decoding="async" />
                  <div className="cart-item__info">
                    <span className="cart-item__brand">{item.brand}</span>
                    <p className="cart-item__title">{item.title}</p>
                    <div className="cart-item__row">
                      <div className="qty">
                        <button onClick={() => updateQty(item.id, item.qty - 1)} aria-label="Decrease">
                          <Minus size={14} />
                        </button>
                        <span>{item.qty}</span>
                        <button onClick={() => updateQty(item.id, item.qty + 1)} aria-label="Increase">
                          <Plus size={14} />
                        </button>
                      </div>
                      <strong>{formatPrice(item.price * item.qty)}</strong>
                    </div>
                  </div>
                  <button className="cart-item__remove" onClick={() => removeFromCart(item.id)} aria-label="Remove">
                    <Trash2 size={16} />
                  </button>
                </li>
              ))}
            </ul>

            <div className="cart-drawer__foot">
              <div className="cart-drawer__total">
                <span>Subtotal</span>
                <strong>{formatPrice(subtotal)}</strong>
              </div>
              <p className="cart-drawer__note">Shipping and discounts calculated at checkout.</p>
              <button
                className="btn btn--primary btn--block"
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
