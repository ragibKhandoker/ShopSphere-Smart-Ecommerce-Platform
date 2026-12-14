import { BadgeCheck, Box, CheckCircle2, CircleX, Clock, Cog, PackageX, Truck, Undo2, Van } from 'lucide-react';
import type { FulfillmentStatus } from '../../types/order.ts';
import { FULFILLMENT_LABELS } from '../../utils/orderStatus.ts';

const ICONS = {
  pending: Clock,
  confirmed: BadgeCheck,
  processing: Cog,
  packed: Box,
  shipped: Truck,
  out_for_delivery: Van,
  delivery_failed: PackageX,
  delivered: CheckCircle2,
  cancelled: CircleX,
  returned: Undo2,
} as const;

// Coloured pill with the status of one seller's part of an order.
export default function FulfillmentBadge({ status }: { status: FulfillmentStatus }) {
  const Icon = ICONS[status];
  return (
    <span className={`order-badge order-badge--${status}`}>
      <Icon size={14} aria-hidden="true" />
      {FULFILLMENT_LABELS[status]}
    </span>
  );
}
