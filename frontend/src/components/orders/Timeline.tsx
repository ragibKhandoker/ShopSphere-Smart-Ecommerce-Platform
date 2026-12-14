import { Check, type LucideIcon } from 'lucide-react';
import { formatDateTime } from '../../utils/orderStatus.ts';

export type StepState = 'done' | 'current' | 'upcoming' | 'cancelled';

export interface TimelineStep {
  key: string;
  label: string;
  /** Shown while there is no time. */
  hint: string;
  icon: LucideIcon;
  state: StepState;
  at?: string;
}

const SPOKEN: Record<StepState, string> = { done: ' (completed)', current: ' (current)', upcoming: ' (upcoming)', cancelled: '' };

// The steps of an order as a line with dots: horizontal on wide screens, vertical on phones, and earlier
// when there are many steps (see orders.css).
export default function Timeline({ steps, label }: { steps: TimelineStep[]; label: string }) {
  return (
    <ol className={`timeline ${steps.length > 4 ? 'timeline--long' : ''}`} aria-label={label}>
      {steps.map(({ key, label: name, hint, icon, state, at }, i) => {
        const next = steps[i + 1];
        // The line after a step is filled once the next step has been reached.
        const lineDone = next && (next.state === 'done' || next.state === 'current');
        const Icon = state === 'done' ? Check : icon;
        return (
          <li
            key={key}
            className={`timeline__step is-${state} ${lineDone ? 'line-done' : ''} ${next?.state === 'cancelled' ? 'line-cancelled' : ''}`}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span className="timeline__dot" aria-hidden="true">
              <Icon size={state === 'done' ? 18 : 17} strokeWidth={state === 'done' ? 3 : 2} />
            </span>
            <div className="timeline__text">
              <strong>{name}</strong>
              <small>{at ? formatDateTime(at) : state === 'upcoming' ? 'Pending' : hint}</small>
              {state === 'current' && <span className="timeline__now">Current status</span>}
            </div>
            <span className="sr-only">{SPOKEN[state]}</span>
          </li>
        );
      })}
    </ol>
  );
}
