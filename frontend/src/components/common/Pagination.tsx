import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Link } from 'react-router-dom';

/** First, last, and the pages around the open one; 0 marks a gap. */
const pageList = (page: number, pages: number) => {
  const wanted = [...new Set([1, page - 1, page, page + 1, pages])].filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b);
  return wanted.flatMap((p, i) => (i && p - wanted[i - 1] > 1 ? [0, p] : [p]));
};

/** Numbered pages. Real links, so a page opens in a new tab and search engines can follow them. */
export default function Pagination({ page, pages, hrefFor }: { page: number; pages: number; hrefFor: (page: number) => string }) {
  if (pages <= 1) return null;
  const step = (to: number, label: string, icon: typeof ChevronLeft) => {
    const Icon = icon;
    return to >= 1 && to <= pages ? (
      <Link to={hrefFor(to)} aria-label={label}>
        <Icon size={17} />
      </Link>
    ) : (
      <span className="is-disabled" aria-hidden="true">
        <Icon size={17} />
      </span>
    );
  };
  return (
    <nav className="pagination" aria-label="Pages">
      {step(page - 1, 'Previous page', ChevronLeft)}
      {pageList(page, pages).map((p, i) =>
        p === 0 ? (
          <span key={`gap-${i}`} aria-hidden="true">
            …
          </span>
        ) : (
          <Link key={p} to={hrefFor(p)} className={p === page ? 'is-active' : ''} aria-current={p === page ? 'page' : undefined} aria-label={`Page ${p}`}>
            {p}
          </Link>
        ),
      )}
      {step(page + 1, 'Next page', ChevronRight)}
    </nav>
  );
}
