import { CheckCircle2, CircleX, PackageCheck, Truck } from 'lucide-react';
import type { OrderStatus } from '../../types/order.ts';
import { STATUS_LABELS } from '../../utils/orderStatus.ts';

const ICONS = { placed: PackageCheck, shipped: Truck, delivered: CheckCircle2, cancelled: CircleX } as const;

// Coloured pill with the order's current status.
export default function OrderStatusBadge({ status }: { status: OrderStatus }) {
  const Icon = ICONS[status];
  return (
    <span className={`order-badge order-badge--${status}`}>
      <Icon size={14} aria-hidden="true" />
      {STATUS_LABELS[status]}
    </span>
  );
}
