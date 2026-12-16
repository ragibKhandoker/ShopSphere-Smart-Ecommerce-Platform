import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

interface ProductCarouselProps {
  /** For screen readers, e.g. "Flash Deals". */
  label: string;
  children: ReactNode;
}

/**
 * A row of cards. On desktop, arrows move it a screenful at a time; on touch screens it is swiped (the
 * arrows are hidden). Cards snap into place, and the row can be scrolled with the keyboard when focused.
 */
export default function ProductCarousel({ label, children }: ProductCarouselProps) {
  const track = useRef<HTMLDivElement>(null);
  const [ends, setEnds] = useState({ start: true, end: true });

  const measure = useCallback(() => {
    const el = track.current;
    if (!el) return;
    // A pixel of slack for fractional scroll positions.
    setEnds({ start: el.scrollLeft <= 1, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 });
  }, []);

  useEffect(() => {
    const el = track.current;
    if (!el) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', measure);
    };
  }, [measure, children]);

  const move = (direction: 1 | -1) => {
    const el = track.current;
    if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: direction * el.clientWidth * 0.9, behavior: reduce ? 'auto' : 'smooth' });
  };

  return (
    <div className="carousel">
      <button type="button" className="carousel__arrow carousel__arrow--prev" onClick={() => move(-1)} disabled={ends.start} aria-label={`Previous ${label}`}>
        <ChevronLeft size={20} />
      </button>
      {/* Focusable, so the row can be scrolled with the arrow keys. */}
      <div ref={track} className="carousel__track" role="region" aria-label={label} tabIndex={0}>
        {children}
      </div>
      <button type="button" className="carousel__arrow carousel__arrow--next" onClick={() => move(1)} disabled={ends.end} aria-label={`More ${label}`}>
        <ChevronRight size={20} />
      </button>
    </div>
  );
}
