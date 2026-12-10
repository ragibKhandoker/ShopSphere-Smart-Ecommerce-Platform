import { CheckCircle2, CircleX, PackageCheck, PackageOpen, Truck } from 'lucide-react';
import type { OrderStatus } from '../../types/order.ts';
import { formatCount } from '../../utils/dashboard.ts';
import { STATUS_LABELS } from '../../utils/orderStatus.ts';

const ORDER: OrderStatus[] = ['placed', 'shipped', 'delivered', 'cancelled'];
const ICONS = { placed: PackageCheck, shipped: Truck, delivered: CheckCircle2, cancelled: CircleX } as const;

interface OrderStatusChartProps {
  byStatus: Record<OrderStatus, number>;
}

const share = (n: number, total: number) => (total ? Math.round((n / total) * 1000) / 10 : 0);

// Horizontal bars: how many of the period's orders are in each status right now.
// One colour for every bar: the status is read from its label and icon, never from colour.
export default function OrderStatusChart({ byStatus }: OrderStatusChartProps) {
  const total = ORDER.reduce((s, k) => s + byStatus[k], 0);
  const max = Math.max(1, ...ORDER.map((k) => byStatus[k]));

  if (total === 0) {
    return (
      <div className="dash-chart__empty dash-chart__empty--static">
        <PackageOpen size={22} aria-hidden="true" />
        <strong>No orders in this period</strong>
        <span>New orders will be counted here by status.</span>
      </div>
    );
  }

  return (
    <ul className="dash-status" aria-label="Orders by status">
      {ORDER.map((status) => {
        const Icon = ICONS[status];
        const count = byStatus[status];
        const pct = share(count, total);
        return (
          <li key={status} className="dash-status__row" tabIndex={0} aria-label={`${STATUS_LABELS[status]}: ${count} orders, ${pct}%`}>
            <span className={`dash-status__name dash-status__name--${status}`}>
              <Icon size={16} aria-hidden="true" />
              {STATUS_LABELS[status]}
            </span>
            <span className="dash-status__track">
              {count > 0 && <span className="dash-status__bar" style={{ width: `${(count / max) * 100}%` }} />}
              <span className="dash-status__value">{formatCount(count)}</span>
            </span>
            <span className="dash-tip dash-tip--bar" role="tooltip">
              <span className="dash-tip__head">{STATUS_LABELS[status]}</span>
              <span className="dash-tip__row">
                <strong>{formatCount(count)}</strong>
                <span>order{count === 1 ? '' : 's'}</span>
              </span>
              <span className="dash-tip__sub">{pct}% of {formatCount(total)}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export function OrderStatusTable({ byStatus }: OrderStatusChartProps) {
  const total = ORDER.reduce((s, k) => s + byStatus[k], 0);
  return (
    <table className="dash-table">
      <thead>
        <tr>
          <th scope="col">Status</th>
          <th scope="col">Orders</th>
          <th scope="col">Share</th>
        </tr>
      </thead>
      <tbody>
        {ORDER.map((s) => (
          <tr key={s}>
            <th scope="row">{STATUS_LABELS[s]}</th>
            <td>{formatCount(byStatus[s])}</td>
            <td>{share(byStatus[s], total)}%</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Total</th>
          <td>{formatCount(total)}</td>
          <td>100%</td>
        </tr>
      </tfoot>
    </table>
  );
}
