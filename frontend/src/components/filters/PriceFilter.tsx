import { useEffect, useId, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import type { ProductFacets } from '../../types/filters.ts';
import { formatPrice } from '../../utils/format.js';

interface PriceFilterProps {
  /** '' : no limit. */
  min: string;
  max: string;
  /** The cheapest and the dearest product there is to choose from. */
  range: ProductFacets['price'];
  onChange: (min: string, max: string) => void;
}

const digits = (v: string) => v.replace(/\D/g, '').slice(0, 8);

/** About a hundred round steps over the range: 1, 2, 5, 10, 20, 50... */
const stepFor = (span: number) => {
  const raw = Math.max(1, span / 100);
  const power = 10 ** Math.floor(Math.log10(raw));
  return ([1, 2, 5].find((n) => n * power >= raw) ?? 10) * power;
};

/** Two boxes and a slider for the same price range. It applies when a box is left or a handle let go. */
export default function PriceFilter({ min, max, range, onChange }: PriceFilterProps) {
  const errorId = useId();
  const [low, setLow] = useState(min);
  const [high, setHigh] = useState(max);
  const [error, setError] = useState('');
  const slider = useRef<HTMLDivElement>(null);

  // Cleared, or changed by the Back button. One by one: applying one box leaves what is being typed
  // in the other alone.
  useEffect(() => {
    setLow(min);
    setError('');
  }, [min]);
  useEffect(() => {
    setHigh(max);
    setError('');
  }, [max]);

  const apply = () => {
    if (low && high && Number(low) > Number(high)) return setError('The minimum can’t be above the maximum');
    setError('');
    if (low !== min || high !== max) onChange(low, high);
  };

  // The slider covers the range in round numbers.
  const step = range ? stepFor(range.max - range.min) : 1;
  const from = range ? Math.floor(range.min / step) * step : 0;
  const to = range ? Math.ceil(range.max / step) * step : 0;
  const hasSlider = to > from;

  // The browser's "change" comes once, when a handle is let go (mouse, touch or keys). React's
  // onChange is every move.
  const latestApply = useRef(apply);
  useEffect(() => {
    latestApply.current = apply;
  });
  useEffect(() => {
    const el = slider.current;
    const done = () => latestApply.current();
    el?.addEventListener('change', done);
    return () => el?.removeEventListener('change', done);
  }, [hasSlider]);

  const within = (v: number) => Math.min(to, Math.max(from, v));
  const left = low ? within(Number(low)) : from;
  const right = high ? within(Number(high)) : to;
  const share = (v: number) => (v - from) / (to - from);

  // The handles can't pass each other. At the end of the slider there is no limit on that side.
  const slideLow = (v: number) => {
    const next = Math.min(v, right - step);
    setLow(next <= from ? '' : String(next));
    setError('');
  };
  const slideHigh = (v: number) => {
    const next = Math.max(v, left + step);
    setHigh(next >= to ? '' : String(next));
    setError('');
  };

  const box = (label: string, name: string, value: string, set: (v: string) => void, hint?: number) => (
    <label>
      <span>{label}</span>
      <span className="filters__money">
        <span aria-hidden="true">৳</span>
        <input
          inputMode="numeric"
          autoComplete="off"
          value={value}
          onChange={(e) => set(digits(e.target.value))}
          onBlur={apply}
          placeholder={hint?.toLocaleString('en-IN')}
          aria-label={name}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
        />
      </span>
    </label>
  );

  return (
    <>
      {hasSlider && (
        <div ref={slider} className="price-slider" style={{ '--from-n': share(left), '--to-n': share(right) } as CSSProperties}>
          <input
            type="range"
            min={from}
            max={to}
            step={step}
            value={left}
            // Both handles at the right end: the lower one on top, as only it can still move.
            style={left > (from + to) / 2 ? { zIndex: 2 } : undefined}
            onChange={(e) => slideLow(Number(e.target.value))}
            aria-label="Minimum price"
            aria-valuetext={formatPrice(left)}
          />
          <input
            type="range"
            min={from}
            max={to}
            step={step}
            value={right}
            onChange={(e) => slideHigh(Number(e.target.value))}
            aria-label="Maximum price"
            aria-valuetext={formatPrice(right)}
          />
        </div>
      )}
      <form
        className="filters__price"
        noValidate
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          apply();
        }}
      >
        {box('Min', 'Minimum price in taka', low, setLow, range ? Math.floor(range.min) : undefined)}
        {box('Max', 'Maximum price in taka', high, setHigh, range ? Math.ceil(range.max) : undefined)}
        <button type="submit" className="btn btn--ghost btn--sm">
          Set price
        </button>
      </form>
      {error && (
        <p className="field__error" id={errorId} role="alert">
          {error}
        </p>
      )}
    </>
  );
}
