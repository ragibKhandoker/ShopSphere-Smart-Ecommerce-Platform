import { useEffect, useRef } from 'react';
import useServerNow from '../../hooks/useServerNow.ts';

interface CampaignCountdownProps {
  /** When the sale starts or ends (ISO, from the server). */
  target: string;
  /** "Flash sale starts in" / "Flash sale ends in". */
  label: string;
  /** Once, when it reaches zero: the page asks the server what is true now. */
  onEnd?: () => void;
  /** boxes: big Days / Hours / Minutes / Seconds tiles. inline: one short line. */
  variant?: 'boxes' | 'inline';
  className?: string;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** How long until `target`, split into days, hours, minutes and seconds. */
export const partsOf = (ms: number) => {
  const total = Math.max(0, Math.floor(ms / 1000));
  return { days: Math.floor(total / 86_400), hours: Math.floor((total % 86_400) / 3600), minutes: Math.floor((total % 3600) / 60), seconds: total % 60 };
};

/**
 * A live countdown to a campaign's start or end, by the server's clock. It never calls the server every second:
 * the time is worked out here, and onEnd lets the page load the new state once it reaches zero.
 */
export default function CampaignCountdown({ target, label, onEnd, variant = 'boxes', className = '' }: CampaignCountdownProps) {
  const now = useServerNow();
  const end = Date.parse(target);
  const left = end - now;
  const { days, hours, minutes, seconds } = partsOf(left);
  const past = left <= 0;
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  // At zero: ask the page to reload once, a moment later so the server's clock has certainly passed it too.
  // If the page still shows this same moment (a slow or cached reply), ask again a few times.
  useEffect(() => {
    if (!past) return;
    let tries = 0;
    const fire = () => {
      tries += 1;
      onEndRef.current?.();
    };
    const first = setTimeout(fire, 1200);
    const again = setInterval(() => tries < 6 && fire(), 5000);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  }, [past, target]);

  const when = new Date(end).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  const spoken = `${label}: ${days} days, ${hours} hours, ${minutes} minutes`;

  if (variant === 'inline') {
    return (
      <span className={`cd-inline ${left < 3_600_000 ? 'is-urgent' : ''} ${className}`} role="timer" aria-label={spoken} title={when}>
        {label} <time dateTime={new Date(end).toISOString()}>{days > 0 ? `${days}d ` : ''}{pad(hours)}:{pad(minutes)}:{pad(seconds)}</time>
      </span>
    );
  }

  const boxes: [number, string][] = [
    [days, 'Days'],
    [hours, 'Hours'],
    [minutes, 'Minutes'],
    [seconds, 'Seconds'],
  ];
  return (
    <div className={`cd ${className}`} role="timer" aria-label={spoken} title={when}>
      <span className="cd__label">{label}</span>
      <div className="cd__boxes" aria-hidden="true">
        {boxes.map(([value, unit], i) => (
          <span key={unit} className="cd__group">
            {i > 0 && <span className="cd__sep">:</span>}
            <span className="cd__box">
              <strong>{pad(value)}</strong>
              <small>{unit}</small>
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
