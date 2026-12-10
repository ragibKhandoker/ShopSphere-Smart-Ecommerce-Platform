import { Check, Home, PackageCheck, Truck, X, type LucideIcon } from 'lucide-react';
import type { Order, OrderStatus } from '../../types/order.ts';
import { formatDateTime, reachedAt } from '../../utils/orderStatus.ts';

type StepState = 'done' | 'current' | 'upcoming' | 'cancelled';

interface Step {
  key: OrderStatus;
  label: string;
  hint: string;
  icon: LucideIcon;
}

const STEPS: Step[] = [
  { key: 'placed', label: 'Order placed', hint: 'We’ve received your order', icon: PackageCheck },
  { key: 'shipped', label: 'Shipped', hint: 'On the way to you', icon: Truck },
  { key: 'delivered', label: 'Delivered', hint: 'Handed over to you', icon: Home },
];

const CANCELLED: Step = { key: 'cancelled', label: 'Cancelled', hint: 'This order won’t be delivered', icon: X };

// Tracking timeline: Placed → Shipped → Delivered. Built only from the order's status and
// statusHistory as returned by the API, so it follows whatever an admin last set.
// Horizontal on wide screens, vertical on phones (see orders.css).
export default function OrderTimeline({ order }: { order: Pick<Order, 'status' | 'statusHistory'> }) {
  let steps: { step: Step; state: StepState; at?: string }[];

  if (order.status === 'cancelled') {
    // Show the steps it really reached, then the cancellation. Never show Delivered as done.
    const reached = STEPS.filter((s) => reachedAt(order, s.key));
    steps = [
      ...reached.map((step) => ({ step, state: 'done' as const, at: reachedAt(order, step.key) })),
      { step: CANCELLED, state: 'cancelled', at: reachedAt(order, 'cancelled') },
    ];
  } else {
    const current = STEPS.findIndex((s) => s.key === order.status);
    steps = STEPS.map((step, i) => ({
      step,
      // The final step, once reached, is simply done.
      state: i < current || (i === current && step.key === 'delivered') ? 'done' : i === current ? 'current' : 'upcoming',
      at: i <= current ? reachedAt(order, step.key) : undefined,
    }));
  }

  return (
    <ol className={`timeline timeline--${steps.length}`} aria-label="Order tracking">
      {steps.map(({ step, state, at }, i) => {
        const next = steps[i + 1];
        // The line after a step is filled once the next step has been reached.
        const lineDone = next && (next.state === 'done' || next.state === 'current');
        const Icon = state === 'done' ? Check : step.icon;
        return (
          <li
            key={step.key}
            className={`timeline__step is-${state} ${lineDone ? 'line-done' : ''} ${next?.state === 'cancelled' ? 'line-cancelled' : ''}`}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span className="timeline__dot" aria-hidden="true">
              <Icon size={state === 'done' ? 18 : 17} strokeWidth={state === 'done' ? 3 : 2} />
            </span>
            <div className="timeline__text">
              <strong>{step.label}</strong>
              <small>
                {at ? formatDateTime(at) : state === 'upcoming' ? 'Pending' : step.hint}
              </small>
              {state === 'current' && <span className="timeline__now">Current status</span>}
            </div>
            <span className="sr-only">
              {state === 'done' ? ' (completed)' : state === 'current' ? ' (current)' : state === 'cancelled' ? '' : ' (upcoming)'}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
