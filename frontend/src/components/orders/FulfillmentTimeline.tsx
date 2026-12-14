import { BadgeCheck, Box, ClipboardList, Cog, House, PackageX, Truck, Undo2, Van, X } from 'lucide-react';
import type { FulfillmentStatus } from '../../types/order.ts';
import { FULFILLMENT_LABELS } from '../../utils/orderStatus.ts';
import Timeline, { type TimelineStep } from './Timeline.tsx';

const STEPS: { key: FulfillmentStatus; icon: TimelineStep['icon'] }[] = [
  { key: 'pending', icon: ClipboardList },
  { key: 'confirmed', icon: BadgeCheck },
  { key: 'processing', icon: Cog },
  { key: 'packed', icon: Box },
  { key: 'shipped', icon: Truck },
  { key: 'out_for_delivery', icon: Van },
  { key: 'delivered', icon: House },
];

interface FulfillmentTimelineProps {
  status: FulfillmentStatus;
  history: { status: FulfillmentStatus; at: string }[];
}

// The steps of one seller's part of an order, from "Order placed" to "Delivered". A cancellation or a
// return comes after the steps that were really reached, and so does a delivery that failed.
export default function FulfillmentTimeline({ status, history }: FulfillmentTimelineProps) {
  const at = (key: FulfillmentStatus) => history.filter((e) => e.status === key).at(-1)?.at;
  const step = ({ key, icon }: (typeof STEPS)[number]) => ({
    key,
    icon,
    label: key === 'pending' ? 'Order placed' : FULFILLMENT_LABELS[key],
    hint: '',
    at: at(key),
  });

  let steps: TimelineStep[];
  if (status === 'cancelled' || status === 'returned' || status === 'delivery_failed') {
    const icon = { cancelled: X, returned: Undo2, delivery_failed: PackageX }[status];
    // Cancelled after it couldn't be delivered: both are worth knowing.
    const failed = status !== 'delivery_failed' && at('delivery_failed');
    steps = [
      ...STEPS.filter((s) => at(s.key)).map((s) => ({ ...step(s), state: 'done' as const })),
      ...(failed ? [{ ...step({ key: 'delivery_failed', icon: PackageX }), state: 'cancelled' as const }] : []),
      { ...step({ key: status, icon }), state: 'cancelled' },
    ];
  } else {
    const current = STEPS.findIndex((s) => s.key === status);
    // Steps that were passed over (no courier says "out for delivery" every time) are left out.
    steps = STEPS.flatMap((s, i) => {
      if (i < current && !at(s.key)) return [];
      const done = i < current || status === 'delivered';
      return [{ ...step(s), state: done ? 'done' : i === current ? 'current' : 'upcoming' }];
    });
  }

  return <Timeline steps={steps} label="Progress" />;
}
