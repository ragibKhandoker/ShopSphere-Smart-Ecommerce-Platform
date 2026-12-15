import Pagination from '../common/Pagination.tsx';
import { PAGE_SIZES, type PageSize } from '../../utils/notifications.ts';

interface NotificationPaginationProps {
  page: number;
  pages: number;
  total: number;
  limit: PageSize;
  /** The link to a page, with the current filters. */
  hrefFor: (page: number) => string;
  onLimit: (limit: PageSize) => void;
}

/** "Showing 11–20 of 57", the pages with Previous and Next, and how many to show per page. */
export default function NotificationPagination({ page, pages, total, limit, hrefFor, onLimit }: NotificationPaginationProps) {
  const first = total ? (page - 1) * limit + 1 : 0;
  const last = Math.min(page * limit, total);
  return (
    <div className="ntf-pagination">
      <p className="ntf-pagination__info" aria-live="polite">
        Showing <strong>{first}</strong>–<strong>{last}</strong> of <strong>{total}</strong>{' '}
        <span className="ntf-pagination__pages">
          · Page {page} of {pages}
        </span>
      </p>
      <Pagination page={page} pages={pages} hrefFor={hrefFor} />
      <label className="ntf-select ntf-select--inline">
        <span>Per page</span>
        <select value={limit} onChange={(e) => onLimit(Number(e.target.value) as PageSize)} aria-label="Notifications per page">
          {PAGE_SIZES.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
