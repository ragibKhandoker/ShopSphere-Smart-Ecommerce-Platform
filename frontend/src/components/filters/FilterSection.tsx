import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

interface FilterSectionProps {
  title: string;
  /** How many choices are active in it. */
  active: number;
  onClear: () => void;
  children: ReactNode;
}

/** One filter of the panel. Opens and closes by its title, which also shows when it is in use. */
export default function FilterSection({ title, active, onClear, children }: FilterSectionProps) {
  return (
    <details className="filter-section" open>
      <summary>
        <span>{title}</span>
        {active > 0 && (
          <span className="filter-count">
            {active}
            <span className="sr-only"> chosen</span>
          </span>
        )}
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      <div className="filter-section__body" role="group" aria-label={title}>
        {children}
        {active > 0 && (
          <button type="button" className="filters__more" onClick={onClear}>
            Clear {title.toLowerCase()}
          </button>
        )}
      </div>
    </details>
  );
}
