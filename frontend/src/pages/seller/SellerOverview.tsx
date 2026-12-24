import {
  AlertCircle,
  ArrowRight,
  Banknote,
  ChartNoAxesCombined,
  Boxes,
  ClipboardList,
  PackageOpen,
  PackagePlus,
  RefreshCw,
  ShoppingBag,
  Store,
  TriangleAlert,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { sellerApi } from '../../api/sellerApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import FulfillmentBadge from '../../components/orders/FulfillmentBadge.tsx';
import StoreLogo from '../../components/store/StoreLogo.tsx';
import SellerStatusBanner, { SellerStatusPill } from '../../components/seller/SellerStatusBanner.tsx';
import StoreSetupCard from '../../components/seller/StoreSetupCard.tsx';
import { useNotifications } from '../../context/NotificationContext.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import type { SellerOverview as Overview } from '../../types/seller.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatCount } from '../../utils/dashboard.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDate } from '../../utils/orderStatus.ts';
import { storeUrl } from '../../utils/stores.ts';

// /seller: the shop at a glance. Status, key numbers, latest orders and products running low.
export default function SellerOverview() {
  const { user, updateUser } = useAuth();
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  // An approval arriving live changes the page: asked again.
  const { arrivals } = useNotifications();

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await sellerApi.overview();
      setData(res);
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    document.title = 'Seller Center | ShopSphere';
  }, []);
  useEffect(() => {
    load();
  }, [load, arrivals]);

  // An admin may have approved / rejected the shop since sign-in: show the latest status everywhere.
  useEffect(() => {
    if (user && data && (user.seller?.status !== data.seller?.status || user.seller?.shopName !== data.seller?.shopName)) {
      updateUser({ ...user, seller: data.seller });
    }
  }, [data, user, updateUser]);

  if (error && !data) {
    return (
      <AccountPanel title="Seller Center">
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your shop"
          action={
            <button type="button" className="btn btn--primary" onClick={load}>
              <RefreshCw size={15} aria-hidden="true" /> Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      </AccountPanel>
    );
  }

  const seller = data ? data.seller : user?.seller;
  const s = data?.stats;
  const approved = seller?.status === 'approved';

  return (
    <div className="seller-page">
      <header className="seller-hero" data-tour="seller-hero">
        <StoreLogo name={seller?.shopName ?? ''} logo={seller?.logo ?? ''} size={64} />
        <div className="seller-hero__text">
          <p className="dash-head__eyebrow">Seller Center</p>
          <h2>{seller?.shopName ?? 'Your shop'}</h2>
          <p>
            {seller && <SellerStatusPill status={seller.status} />}
            {seller && (
              <span className="seller-hero__meta">
                {seller.businessType === 'company' ? 'Registered business' : 'Individual seller'} · Joined{' '}
                {formatDate(seller.appliedAt)}
              </span>
            )}
          </p>
        </div>
        {/* Until approved, the banner below carries the next step instead. */}
        {approved && (
          <div className="seller-hero__actions">
            <Link to="/seller/analytics" className="btn btn--ghost">
              <ChartNoAxesCombined size={17} aria-hidden="true" /> Analytics
            </Link>
            <Link to={storeUrl(seller.slug)} className="btn btn--ghost">
              <Store size={17} aria-hidden="true" /> View store
            </Link>
            <Link to="/seller/products/new" className="btn btn--primary">
              <PackagePlus size={17} aria-hidden="true" /> Add product
            </Link>
          </div>
        )}
      </header>

      {seller !== undefined && (
        <SellerStatusBanner seller={seller}>
          <Link to="/seller/shop" className="btn btn--primary btn--sm">
            Set up shop
          </Link>
        </SellerStatusBanner>
      )}

      <StoreSetupCard products={s ? { listed: s.products, live: s.liveProducts } : null} />

      <div className="dash-stats" data-tour="seller-stats">
        <StatisticsCard
          loading={!s}
          title="Revenue"
          icon={Banknote}
          tone="primary"
          value={s && formatPrice(s.revenue)}
          hint="From paid orders of your products"
        />
        <StatisticsCard
          loading={!s}
          title="Orders"
          icon={ShoppingBag}
          tone="accent"
          value={s && formatCount(s.orders)}
          hint={s && `${formatCount(s.pendingOrders)} waiting to be delivered`}
        />
        <StatisticsCard
          loading={!s}
          title="Products"
          icon={Boxes}
          tone="info"
          value={s && formatCount(s.products)}
          hint={s && (s.products ? `${formatCount(s.liveProducts)} live in the shop` : 'None listed yet')}
        />
        <StatisticsCard
          loading={!s}
          title="Units sold"
          icon={PackageOpen}
          tone="success"
          value={s && formatCount(s.unitsSold)}
          hint={s && (s.outOfStock ? `${formatCount(s.outOfStock)} product${s.outOfStock === 1 ? '' : 's'} out of stock` : 'Cancelled orders not counted')}
        />
      </div>

      <div className="acc-duo seller-duo">
        <AccountPanel
          title="Latest orders"
          description="Orders that include your products."
          action={
            <Link to="/seller/orders" className="acc-link">
              View all <ArrowRight size={14} aria-hidden="true" />
            </Link>
          }
        >
          {!data ? (
            <div className="acc-skeleton-lines" aria-hidden="true">
              <span className="skeleton" />
              <span className="skeleton" />
              <span className="skeleton" />
            </div>
          ) : data.recentOrders.length === 0 ? (
            <EmptyState icon={<ClipboardList size={26} />} title="No orders yet">
              {approved ? 'Orders for your products will show up here.' : 'Once your shop is approved and products are live, orders appear here.'}
            </EmptyState>
          ) : (
            <ul className="seller-mini-list">
              {data.recentOrders.map((o) => (
                <li key={o.id}>
                  <div>
                    <strong>
                      <Link to={`/seller/orders/${o.id}`}>#{o.orderNumber}</Link>
                    </strong>
                    <small>
                      {o.customerName} · {formatDate(o.createdAt)} · {o.items.reduce((n, i) => n + i.quantity, 0)} item
                      {o.items.reduce((n, i) => n + i.quantity, 0) === 1 ? '' : 's'}
                    </small>
                  </div>
                  <span className="seller-mini-list__amount">{formatPrice(o.subtotal)}</span>
                  <FulfillmentBadge status={o.status} />
                </li>
              ))}
            </ul>
          )}
        </AccountPanel>

        <AccountPanel
          title="Running low"
          description="At or below the limit you set for each product."
          action={
            <Link to="/seller/inventory-alerts" className="acc-link">
              Inventory alerts <ArrowRight size={14} aria-hidden="true" />
            </Link>
          }
        >
          {!data ? (
            <div className="acc-skeleton-lines" aria-hidden="true">
              <span className="skeleton" />
              <span className="skeleton" />
            </div>
          ) : data.lowStock.length === 0 ? (
            <EmptyState icon={<Boxes size={26} />} title={s?.products ? 'Stock looks healthy' : 'No products yet'}>
              {s?.products ? 'None of your products is running low.' : 'Products you add will be watched here.'}
            </EmptyState>
          ) : (
            <ul className="seller-mini-list">
              {data.lowStock.map((p) => (
                <li key={p.id}>
                  <img src={p.image} alt="" width={40} height={40} loading="lazy" />
                  <div>
                    <strong title={p.title}>{p.title}</strong>
                    <small>{formatPrice(p.price)}</small>
                  </div>
                  <span className={`stock-chip ${p.stock === 0 ? 'stock-chip--out' : 'stock-chip--low'}`}>
                    <TriangleAlert size={13} aria-hidden="true" />
                    {p.stock === 0 ? 'Out of stock' : `${p.stock} left`}
                  </span>
                  <Link to={`/seller/products/${p.id}/edit`} className="btn btn--ghost btn--sm">
                    Restock
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </AccountPanel>
      </div>

      {loading && data && (
        <p className="sr-only" role="status">
          Refreshing…
        </p>
      )}
    </div>
  );
}
