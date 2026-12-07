import { Heart, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useShop } from '../context/ShopContext.tsx';
import useApi from '../hooks/useApi.js';
import { formatPrice, initials } from '../utils/format.js';
import { fixedImg } from '../utils/image.js';

const SECTIONS = [
  { id: 'overview', label: 'Overview' },
  { id: 'orders', label: 'Orders' },
  { id: 'wishlist', label: 'Wishlist' },
  { id: 'profile', label: 'Profile' },
  { id: 'security', label: 'Sign-in & security' },
];

const WISHLIST_PREVIEW = 4;

const greeting = () => {
  const h = new Date().getHours();
  if (h < 5) return 'Good evening';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
};

// Highlights the sidebar link of the section currently on screen.
function useActiveSection(ids) {
  const [active, setActive] = useState(ids[0]);
  useEffect(() => {
    if (!('IntersectionObserver' in window)) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      { rootMargin: '-140px 0px -55% 0px' },
    );
    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });
    return () => {
      observer.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return active;
}

// Signed-in dashboard. Profile data comes from the protected GET /api/auth/me;
// cart and wishlist come from the shop context.
export default function AccountPage() {
  const { user, logout } = useAuth();
  const { cart, cartCount, subtotal, wishlist, setCartOpen, addToCart, toggleWishlist, notify } = useShop();
  const navigate = useNavigate();
  const active = useActiveSection(SECTIONS.map((s) => s.id));

  const wishlistKey = wishlist.join(',');
  const { data: saved, loading: savedLoading } = useApi(
    () => (wishlist.length ? api.getProducts({ ids: wishlistKey, limit: wishlist.length }) : Promise.resolve({ products: [] })),
    [wishlistKey],
  );
  // Keep the order the user saved them in, newest first.
  const savedProducts = (saved?.products || [])
    .slice()
    .sort((a, b) => wishlist.indexOf(b.id) - wishlist.indexOf(a.id));

  const firstName = user.name.split(' ')[0];
  const memberSince = new Date(user.createdAt).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

  const checklist = [
    { label: 'Create your account', done: true },
    { label: 'Add a mobile number for delivery updates', done: Boolean(user.phone) },
    { label: 'Save a product to your wishlist', done: wishlist.length > 0 },
    { label: 'Add something to your cart', done: cart.length > 0 },
  ];
  const doneCount = checklist.filter((c) => c.done).length;
  const progress = Math.round((doneCount / checklist.length) * 100);

  const onLogout = async () => {
    await logout();
    notify('See you soon! Your cart and wishlist are saved on this device.', {
      title: 'Signed out successfully',
      variant: 'info',
    });
    navigate('/', { replace: true });
  };

  const jumpTo = (e, id) => {
    e.preventDefault();
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="container account">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <span aria-hidden="true">/</span>
        <span>My account</span>
      </nav>

      <div className="account__layout">
        {/* ---------- Sidebar ---------- */}
        <aside className="account-nav" aria-label="Account sections">
          <div className="account-nav__user">
            <span className="account-nav__avatar" aria-hidden="true">
              {initials(user.name)}
            </span>
            <div>
              <strong>{user.name}</strong>
              <small>{user.email}</small>
            </div>
          </div>
          <ul className="account-nav__links">
            {SECTIONS.map((s) => (
              <li key={s.id}>
                <a
                  href={`#${s.id}`}
                  onClick={(e) => jumpTo(e, s.id)}
                  className={active === s.id ? 'is-active' : ''}
                  aria-current={active === s.id ? 'true' : undefined}
                >
                  {s.label}
                  {s.id === 'wishlist' && wishlist.length > 0 && <span>{wishlist.length}</span>}
                </a>
              </li>
            ))}
          </ul>
          <button type="button" className="account-nav__logout" onClick={onLogout}>
            Sign out
          </button>
        </aside>

        <div className="account__content">
          {/* ---------- Overview ---------- */}
          <section id="overview" className="account-welcome">
            <div>
              <p className="account-welcome__hello">{greeting()},</p>
              <h1>{firstName}</h1>
              <p className="account-welcome__meta">
                Member since {memberSince}
                <span aria-hidden="true">·</span>
                {user.role === 'admin' ? 'Administrator' : 'Customer account'}
              </p>
            </div>
            <Link to="/shop" className="btn btn--primary">
              Continue shopping
            </Link>
          </section>

          <div className="account-stats">
            <button type="button" className="account-stat" onClick={() => setCartOpen(true)}>
              <span className="account-stat__label">In your cart</span>
              <strong>{cartCount}</strong>
              <small>{cartCount ? `${formatPrice(subtotal)} subtotal` : 'Nothing added yet'}</small>
              <span className="account-stat__link">{cartCount ? 'Review cart' : 'Open cart'}</span>
            </button>
            <a href="#wishlist" className="account-stat" onClick={(e) => jumpTo(e, 'wishlist')}>
              <span className="account-stat__label">Wishlist</span>
              <strong>{wishlist.length}</strong>
              <small>{wishlist.length === 1 ? 'Item saved for later' : 'Items saved for later'}</small>
              <span className="account-stat__link">See saved items</span>
            </a>
            <a href="#orders" className="account-stat" onClick={(e) => jumpTo(e, 'orders')}>
              <span className="account-stat__label">Orders</span>
              <strong>0</strong>
              <small>No orders placed yet</small>
              <span className="account-stat__link">Order history</span>
            </a>
          </div>

          {progress < 100 && (
            <section className="account-card account-setup" aria-label="Account setup">
              <div className="account-setup__head">
                <div>
                  <h2>Finish setting up your account</h2>
                  <p>
                    {doneCount} of {checklist.length} steps done
                  </p>
                </div>
                <span className="account-setup__pct">{progress}%</span>
              </div>
              <div className="account-setup__bar">
                <span style={{ width: `${progress}%` }} />
              </div>
              <ul className="account-setup__list">
                {checklist.map((c) => (
                  <li key={c.label} className={c.done ? 'is-done' : ''}>
                    {c.label}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* ---------- Orders ---------- */}
          <section id="orders" className="account-card">
            <div className="account-card__head">
              <h2>Recent orders</h2>
            </div>
            <div className="account-empty">
              <strong>You haven’t placed any orders yet</strong>
              <p>Once you check out, your orders and their delivery status will show up here.</p>
              <Link to="/shop?deal=flash" className="btn btn--ghost">
                See today’s deals
              </Link>
            </div>
          </section>

          {/* ---------- Wishlist ---------- */}
          <section id="wishlist" className="account-card">
            <div className="account-card__head">
              <h2>
                Wishlist <span className="account-card__count">{wishlist.length}</span>
              </h2>
              {wishlist.length > WISHLIST_PREVIEW && (
                <small>
                  Showing {WISHLIST_PREVIEW} of {wishlist.length}
                </small>
              )}
            </div>

            {wishlist.length === 0 ? (
              <div className="account-empty">
                <strong>Nothing saved yet</strong>
                <p>
                  Tap the <Heart size={14} aria-label="heart" /> on any product to keep it here for later.
                </p>
                <Link to="/shop" className="btn btn--ghost">
                  Browse products
                </Link>
              </div>
            ) : (
              <ul className="saved-list">
                {savedLoading && !saved
                  ? Array.from({ length: Math.min(wishlist.length, WISHLIST_PREVIEW) }, (_, i) => (
                      <li key={i} className="saved-item saved-item--skeleton">
                        <span className="skeleton" />
                      </li>
                    ))
                  : savedProducts.slice(0, WISHLIST_PREVIEW).map((p) => (
                      <li key={p.id} className="saved-item">
                        <img {...fixedImg(p.image, 72)} alt="" loading="lazy" decoding="async" />
                        <div className="saved-item__info">
                          <small>{p.brand}</small>
                          <p title={p.title}>{p.title}</p>
                          <strong>{formatPrice(p.price)}</strong>
                        </div>
                        <div className="saved-item__actions">
                          <button type="button" className="btn btn--primary btn--sm" onClick={() => addToCart(p)}>
                            Add to cart
                          </button>
                          <button
                            type="button"
                            className="saved-item__remove"
                            onClick={() => toggleWishlist(p)}
                            aria-label={`Remove ${p.title} from wishlist`}
                            title="Remove"
                          >
                            <Trash2 size={16} />
                          </button>
                        </div>
                      </li>
                    ))}
              </ul>
            )}
          </section>

          {/* ---------- Profile ---------- */}
          <section id="profile" className="account-card">
            <div className="account-card__head">
              <h2>Profile</h2>
            </div>
            <dl className="account-profile">
              <div>
                <dt>Full name</dt>
                <dd>{user.name}</dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd title={user.email}>{user.email}</dd>
              </div>
              <div>
                <dt>Mobile number</dt>
                <dd className={user.phone ? '' : 'is-missing'}>{user.phone || 'Not added yet'}</dd>
              </div>
              <div>
                <dt>Member since</dt>
                <dd>{memberSince}</dd>
              </div>
            </dl>
          </section>

          {/* ---------- Security ---------- */}
          <section id="security" className="account-card">
            <div className="account-card__head">
              <h2>Sign-in &amp; security</h2>
            </div>
            <ul className="account-security">
              <li>
                <div>
                  <strong>Password</strong>
                  <p>Stored encrypted. Nobody can read it, including our team.</p>
                </div>
              </li>
              <li>
                <div>
                  <strong>This device</strong>
                  <p>You’re signed in here as {user.email}.</p>
                </div>
                <button type="button" className="btn btn--ghost" onClick={onLogout}>
                  Sign out
                </button>
              </li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
