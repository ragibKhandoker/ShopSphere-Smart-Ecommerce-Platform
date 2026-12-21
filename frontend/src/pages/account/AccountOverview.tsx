import { ChevronRight, Heart, MapPin, Package, Pencil, ShoppingCart, type LucideIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { accountApi } from '../../api/accountApi.ts';
import { ordersApi } from '../../api/ordersApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import { memberSinceText } from '../../components/account/ProfileForm.tsx';
import ProfileSetupCard from '../../components/account/ProfileSetupCard.tsx';
import OrderProgress from '../../components/orders/OrderProgress.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import { useWishlist } from '../../context/WishlistContext.tsx';
import type { Address } from '../../types/account.ts';
import type { OrderPage } from '../../types/order.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDate, itemCount } from '../../utils/orderStatus.ts';

const greeting = () => {
  const h = new Date().getHours();
  if (h >= 5 && h < 12) return 'Good morning';
  if (h >= 12 && h < 17) return 'Good afternoon';
  return 'Good evening';
};

interface StatProps {
  icon: LucideIcon;
  tone: 'primary' | 'accent' | 'success' | 'danger';
  label: string;
  value: ReactNode;
  note: string;
  to?: string;
  onClick?: () => void;
}

function Stat({ icon: Icon, tone, label, value, note, to, onClick }: StatProps) {
  const body = (
    <>
      <span className={`acc-stat__icon acc-stat__icon--${tone}`} aria-hidden="true">
        <Icon size={20} />
      </span>
      <span className="acc-stat__text">
        <span className="acc-stat__label">{label}</span>
        <strong>{value}</strong>
        <small>{note}</small>
      </span>
      <ChevronRight size={18} className="acc-stat__chev" aria-hidden="true" />
    </>
  );
  return to ? (
    <Link to={to} className="acc-stat">
      {body}
    </Link>
  ) : (
    <button type="button" className="acc-stat" onClick={onClick}>
      {body}
    </button>
  );
}

// Account home: greeting, profile setup, counters, and short summaries of the profile and default address.
export default function AccountOverview() {
  const { user } = useAuth();
  const { cartCount, subtotal, setCartOpen } = useShop();
  const { count: saved } = useWishlist();
  const [addresses, setAddresses] = useState<Address[] | null>(null);
  const [orders, setOrders] = useState<OrderPage | null>(null);

  useEffect(() => {
    let cancelled = false;
    accountApi
      .getAddresses()
      .then((res) => !cancelled && setAddresses(res.addresses))
      .catch(() => !cancelled && setAddresses([]));
    ordersApi
      .mine(1, 3)
      .then((res) => !cancelled && setOrders(res))
      .catch(() => !cancelled && setOrders({ orders: [], total: 0, page: 1, pages: 0 }));
    return () => {
      cancelled = true;
    };
  }, []);

  if (!user) return null;
  const defaultAddress = addresses?.find((a) => a.isDefault);

  return (
    <div className="acc-stack">
      <section className="acc-hero" data-tour="account-hero">
        <div>
          <p className="acc-hero__hello">{greeting()},</p>
          <h1>{user.name.split(' ')[0]}</h1>
          <p className="acc-hero__meta">Manage your orders, saved addresses and account details in one place.</p>
        </div>
        <Link to="/shop" className="btn btn--primary">
          Continue shopping
        </Link>
      </section>

      <ProfileSetupCard addresses={addresses} onAddressesChange={setAddresses} />

      <div className="acc-stats">
        <Stat
          icon={Package}
          tone="primary"
          label="Orders"
          value={orders ? orders.total : '–'}
          note={!orders || orders.total === 0 ? 'No orders yet' : orders.total === 1 ? 'Order placed' : 'Orders placed'}
          to="/my-orders"
        />
        <Stat
          icon={Heart}
          tone="danger"
          label="Wishlist"
          value={saved}
          note={saved === 1 ? 'Saved item' : 'Saved items'}
          to="/wishlist"
        />
        <Stat
          icon={ShoppingCart}
          tone="accent"
          label="Cart"
          value={cartCount}
          note={cartCount ? `${formatPrice(subtotal)} subtotal` : 'Cart is empty'}
          onClick={() => setCartOpen(true)}
        />
        <Stat
          icon={MapPin}
          tone="success"
          label="Addresses"
          value={addresses ? addresses.length : '–'}
          note={addresses?.length === 1 ? 'Saved address' : 'Saved addresses'}
          to="/account/addresses"
        />
      </div>

      <div className="acc-duo">
        <AccountPanel
          title="Personal information"
          action={
            <Link to="/account/profile" className="acc-link">
              <Pencil size={14} /> Edit
            </Link>
          }
        >
          <dl className="info-list info-list--compact">
            <div>
              <dt>Name</dt>
              <dd>{user.name}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd title={user.email}>{user.email}</dd>
            </div>
            <div>
              <dt>Mobile</dt>
              <dd className={user.phone ? '' : 'is-missing'}>{user.phone || 'Not added yet'}</dd>
            </div>
            <div>
              <dt>Member since</dt>
              <dd>{memberSinceText(user)}</dd>
            </div>
          </dl>
        </AccountPanel>

        <AccountPanel
          title="Default delivery address"
          action={
            <Link to="/account/addresses" className="acc-link">
              Manage
            </Link>
          }
        >
          {addresses === null ? (
            <div className="acc-skeleton-lines" aria-busy="true">
              <span className="skeleton" />
              <span className="skeleton" />
              <span className="skeleton" />
            </div>
          ) : defaultAddress ? (
            <div className="default-address">
              <strong>{defaultAddress.fullName}</strong>
              <address>
                {defaultAddress.street}
                <br />
                {defaultAddress.city}, {defaultAddress.state} {defaultAddress.postalCode}
                <br />
                {defaultAddress.country}
              </address>
              <small>{defaultAddress.phone}</small>
            </div>
          ) : (
            <div className="acc-inline-empty">
              <p>You haven’t saved a delivery address yet.</p>
              <Link to="/account/addresses" className="btn btn--ghost btn--sm">
                Add an address
              </Link>
            </div>
          )}
        </AccountPanel>
      </div>

      <AccountPanel
        title="Recent orders"
        action={
          <Link to="/my-orders" className="acc-link">
            View all
          </Link>
        }
      >
        {orders === null ? (
          <div className="acc-skeleton-lines" aria-busy="true">
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        ) : orders.orders.length === 0 ? (
          <EmptyState
            icon={<Package size={26} />}
            title="No orders yet"
            action={
              <Link to="/shop?deal=flash" className="btn btn--ghost">
                See today’s deals
              </Link>
            }
          >
            When you place an order, you can follow its delivery here.
          </EmptyState>
        ) : (
          <ul className="recent-orders">
            {orders.orders.map((o) => (
              <li key={o.id}>
                <Link to={`/my-orders/${o.id}`}>
                  <span className="recent-orders__id">
                    <strong>#{o.orderNumber}</strong>
                    <small>
                      {formatDate(o.createdAt)} · {itemCount(o)} {itemCount(o) === 1 ? 'item' : 'items'}
                    </small>
                  </span>
                  <OrderProgress order={o} />
                  <strong className="recent-orders__total">{formatPrice(o.total)}</strong>
                  <ChevronRight size={18} className="recent-orders__chev" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </AccountPanel>
    </div>
  );
}
