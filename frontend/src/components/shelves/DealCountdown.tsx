import { Clock3 } from 'lucide-react';
import { timeLeft } from '../../utils/homepage.ts';

interface DealCountdownProps {
  /** When the deal ends, in the server's clock (ms). */
  endsAt: number;
  /** The server's clock now (ms). */
  serverNow: number;
  /** "card": a small line on a product card; "header": the shelf's "next deal ends" boxes. */
  variant?: 'card' | 'header';
}

const HOUR = 3_600_000;

/** Time left on a flash deal, from the end time the server set, by the server's clock. */
export default function DealCountdown({ endsAt, serverNow, variant = 'card' }: DealCountdownProps) {
  const left = Math.max(0, endsAt - serverNow);
  const ending = new Date(endsAt).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });

  if (variant === 'header') {
    const total = Math.floor(left / 1000);
    const parts: [number, string][] = [
      [Math.floor(total / 86_400), 'Days'],
      [Math.floor((total % 86_400) / 3600), 'Hrs'],
      [Math.floor((total % 3600) / 60), 'Min'],
      [total % 60, 'Sec'],
    ];
    return (
      <div className="countdown" role="timer" aria-label={`Next deal ends ${ending}`}>
        <span className="countdown__label">Next deal ends in</span>
        {parts
          .filter(([value, unit]) => unit !== 'Days' || value > 0)
          .map(([value, unit]) => (
            <span key={unit} className="countdown__box">
              <strong>{String(value).padStart(2, '0')}</strong>
              <small>{unit}</small>
            </span>
          ))}
      </div>
    );
  }

  return (
    <p className={`deal-timer ${left < HOUR ? 'is-urgent' : ''}`} title={`Ends ${ending}`}>
      <Clock3 size={13} aria-hidden="true" />
      <span>
        Ends in <time dateTime={new Date(endsAt).toISOString()}>{timeLeft(left)}</time>
      </span>
    </p>
  );
}
