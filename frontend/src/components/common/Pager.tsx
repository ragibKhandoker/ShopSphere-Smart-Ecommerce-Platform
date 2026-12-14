import { ChevronLeft, ChevronRight } from 'lucide-react';

interface PagerProps {
  page: number;
  pages: number;
  disabled: boolean;
  onPage: (page: number) => void;
}

/** Previous and next, for lists whose page isn't in the URL. */
export default function Pager({ page, pages, disabled, onPage }: PagerProps) {
  if (pages <= 1) return null;
  return (
    <div className="admin-pager">
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => onPage(page - 1)} disabled={page <= 1 || disabled}>
        <ChevronLeft size={15} /> Previous
      </button>
      <span>
        Page {page} of {pages}
      </span>
      <button type="button" className="btn btn--ghost btn--sm" onClick={() => onPage(page + 1)} disabled={page >= pages || disabled}>
        Next <ChevronRight size={15} />
      </button>
    </div>
  );
}
