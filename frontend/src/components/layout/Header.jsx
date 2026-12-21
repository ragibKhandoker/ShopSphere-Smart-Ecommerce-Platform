import { Heart, Menu, ShoppingBag } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useShop } from '../../context/ShopContext.tsx';
import { useWishlist } from '../../context/WishlistContext.tsx';
import { formatPrice } from '../../utils/format.js';
import Logo from '../common/Logo.jsx';
import ThemeToggle from '../common/ThemeToggle.jsx';
import NotificationBell from '../notifications/NotificationBell.tsx';
import SearchBar from '../search/SearchBar.tsx';
import WishlistCount from '../wishlist/WishlistCount.tsx';
import AccountMenu from './AccountMenu.jsx';

export default function Header({ onOpenMenu }) {
  const { cartCount, subtotal, setCartOpen } = useShop();
  const { count: saved } = useWishlist();

  return (
    <header className="header">
      <div className="container header__inner">
        <button className="header__menu-btn" aria-label="Open menu" onClick={onOpenMenu}>
          <Menu size={22} />
        </button>

        <Logo />

        <SearchBar />

        <div className="header__actions">
          <AccountMenu />

          <ThemeToggle />

          <NotificationBell />

          {/* Signed out: the sign-in page opens first, then the wishlist. */}
          <Link to="/wishlist" data-tour="wishlist" className="header__circle header__icon-btn" aria-label={`Wishlist, ${saved} ${saved === 1 ? 'item' : 'items'}`}>
            <Heart size={20} />
            <WishlistCount />
          </Link>

          <button className="header__cart" data-tour="cart" onClick={() => setCartOpen(true)} aria-label={`Open cart, ${cartCount} items`}>
            <span className="header__cart-icon">
              <ShoppingBag size={20} />
              {cartCount > 0 && <span className="badge">{cartCount > 99 ? '99+' : cartCount}</span>}
            </span>
            <span className="header__action-text">
              <small>My Cart</small>
              <strong>{formatPrice(subtotal)}</strong>
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
