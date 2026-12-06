import { Star } from 'lucide-react';

export default function Rating({ value, count, size = 14 }) {
  return (
    <div className="rating" aria-label={`Rated ${value} out of 5`}>
      <span className="rating__stars">
        {[1, 2, 3, 4, 5].map((n) => (
          <Star
            key={n}
            size={size}
            className={n <= Math.round(value) ? 'is-filled' : ''}
            fill="currentColor"
            strokeWidth={0}
          />
        ))}
      </span>
      {count !== undefined && <span className="rating__count">({count.toLocaleString('en-IN')})</span>}
    </div>
  );
}
