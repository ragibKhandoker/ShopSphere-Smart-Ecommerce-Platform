import { Home, PackageCheck, Truck, X } from 'lucide-react';
import type { Order, OrderStatus } from '../../types/order.ts';
import { reachedAt } from '../../utils/orderStatus.ts';
import Timeline, { type TimelineStep } from './Timeline.tsx';

type Step = Omit<TimelineStep, 'state' | 'at' | 'key'> & { key: OrderStatus };

const STEPS: Step[] = [
  { key: 'placed', label: 'Order placed', hint: 'We’ve received your order', icon: PackageCheck },
  { key: 'shipped', label: 'Shipped', hint: 'On the way to you', icon: Truck },
  { key: 'delivered', label: 'Delivered', hint: 'Handed over to you', icon: Home },
];

const CANCELLED: Step = { key: 'cancelled', label: 'Cancelled', hint: 'This order won’t be delivered', icon: X };

// Tracking timeline of a whole order: Placed → Shipped → Delivered. Built only from the order's status and
// statusHistory as returned by the API.
export default function OrderTimeline({ order }: { order: Pick<Order, 'status' | 'statusHistory'> }) {
  let steps: TimelineStep[];

  if (order.status === 'cancelled') {
    // Show the steps it really reached, then the cancellation. Never show Delivered as done.
    const reached = STEPS.filter((s) => reachedAt(order, s.key));
    steps = [
      ...reached.map((step) => ({ ...step, state: 'done' as const, at: reachedAt(order, step.key) })),
      { ...CANCELLED, state: 'cancelled', at: reachedAt(order, 'cancelled') },
    ];
  } else {
    const current = STEPS.findIndex((s) => s.key === order.status);
    steps = STEPS.map((step, i) => ({
      ...step,
      // The final step, once reached, is simply done.
      state: i < current || (i === current && step.key === 'delivered') ? 'done' : i === current ? 'current' : 'upcoming',
      at: i <= current ? reachedAt(order, step.key) : undefined,
    }));
  }

  return <Timeline steps={steps} label="Order tracking" />;
}
