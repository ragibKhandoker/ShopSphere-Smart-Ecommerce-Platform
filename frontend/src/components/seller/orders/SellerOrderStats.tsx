import { BadgeCheck, CheckCircle2, CircleX, Clock, Cog, ShoppingBag, Truck } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { FulfillmentStatus } from '../../../types/order.ts';
import type { SellerOrderStats as Stats } from '../../../types/seller.ts';
import { formatCount } from '../../../utils/dashboard.ts';
import { formatPrice } from '../../../utils/format.js';

const CARDS = [
  { status: 'all', title: 'Total orders', icon: ShoppingBag, tone: 'neutral' },
  { status: 'pending', title: 'Pending', icon: Clock, tone: 'warning' },
  { status: 'confirmed', title: 'Confirmed', icon: BadgeCheck, tone: 'info' },
  { status: 'processing', title: 'Processing', icon: Cog, tone: 'purple' },
  { status: 'shipped', title: 'Shipped', icon: Truck, tone: 'primary' },
  { status: 'delivered', title: 'Delivered', icon: CheckCircle2, tone: 'success' },
  { status: 'cancelled', title: 'Cancelled', icon: CircleX, tone: 'danger' },
] as const;

interface SellerOrderStatsProps {
  stats: Stats | null;
  /** The open status filter. */
  active: FulfillmentStatus | 'all';
  hrefFor: (status: FulfillmentStatus | 'all') => string;
}

/** All of the seller's orders in numbers. Each card opens the list with that status. */
export default function SellerOrderStats({ stats, active, hrefFor }: SellerOrderStatsProps) {
  const count = (status: FulfillmentStatus) => stats?.byStatus[status] ?? 0;
  const hints: Record<(typeof CARDS)[number]['status'], string> = {
    all: `${formatCount(stats?.itemsSold ?? 0)} items sold`,
    pending: 'Waiting for you',
    confirmed: 'Ready to prepare',
    processing: `${count('packed')} packed`,
    shipped: `${count('out_for_delivery')} out for delivery${count('delivery_failed') ? `, ${count('delivery_failed')} failed` : ''}`,
    delivered: 'Handed over',
    cancelled: 'Not sold',
  };

  return (
    <div className="so-stats">
      <div className="so-cards">
        {CARDS.map(({ status, title, icon: Icon, tone }) => (
          <Link
            key={status}
            to={hrefFor(status)}
            className={`so-card ${active === status ? 'is-active' : ''}`}
            aria-current={active === status ? 'true' : undefined}
            preventScrollReset
          >
            <span className={`so-card__icon so-card__icon--${tone}`} aria-hidden="true">
              <Icon size={18} />
            </span>
            <span className="so-card__title">{title}</span>
            {stats ? (
              <strong>{formatCount(status === 'all' ? stats.totalOrders : count(status))}</strong>
            ) : (
              <span className="skeleton so-card__skeleton" aria-hidden="true" />
            )}
            <small>{stats ? hints[status] : ' '}</small>
          </Link>
        ))}
      </div>

      <div className="so-money">
        <dl>
          <div>
            <dt>Order value</dt>
            <dd>{stats ? formatPrice(stats.orderValue) : '…'}</dd>
            <small>Without cancelled orders</small>
          </div>
          <div className="is-received">
            <dt>Paid by customers</dt>
            <dd>{stats ? formatPrice(stats.paymentsReceived) : '…'}</dd>
            <small>Received by ShopSphere</small>
          </div>
          <div>
            <dt>Not paid yet</dt>
            <dd>{stats ? formatPrice(stats.paymentsDue) : '…'}</dd>
            <small>Collected on delivery</small>
          </div>
          <div>
            <dt>Average order</dt>
            <dd>{stats ? formatPrice(Math.round(stats.averageOrderValue)) : '…'}</dd>
            <small>Your items only</small>
          </div>
        </dl>
        <p>These are sales figures, not payouts: ShopSphere collects the payments and confirms them.</p>
      </div>
    </div>
  );
}
