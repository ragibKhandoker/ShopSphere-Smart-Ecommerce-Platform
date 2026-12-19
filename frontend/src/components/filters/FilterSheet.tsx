import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { CategoryNode } from '../../types/category.ts';
import type { FilterValues, LoadProducts, ProductFacets } from '../../types/filters.ts';
import { NO_FILTERS, filterChips } from '../../utils/productFilters.ts';
import ProductFilters from './ProductFilters.tsx';

interface FilterSheetProps {
  /** The filters in use. */
  values: FilterValues;
  facets?: ProductFacets;
  total?: number;
  categories: CategoryNode[];
  hideBrands?: boolean;
  load: LoadProducts;
  onApply: (values: FilterValues) => void;
  onClose: () => void;
}

const COUNT_DELAY = 300;

/**
 * The filters on phones and tablets: a panel over the page, open while it is rendered. Choices are
 * collected here and used all at once with "Apply filters"; closing it any other way drops them.
 */
export default function FilterSheet({ values, facets, total, categories, hideBrands, load, onApply, onClose }: FilterSheetProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(values);
  const [preview, setPreview] = useState<{ facets?: ProductFacets; total?: number }>({ facets, total });
  const [counting, setCounting] = useState(false);

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  // What the choices so far would show, for the button and the counts.
  useEffect(() => {
    if (draft === values) return;
    let cancelled = false;
    setCounting(true);
    const timer = setTimeout(() => {
      load({ ...draft, limit: 1 })
        .then((res) => !cancelled && setPreview({ facets: res.facets, total: res.total }))
        // The counts are only a help: without them the filters can still be applied.
        .catch(() => !cancelled && setPreview((p) => ({ facets: p.facets })))
        .finally(() => !cancelled && setCounting(false));
    }, COUNT_DELAY);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // `values` is a new object on every render of the page; only a change in here counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, load]);

  // close() gives the focus back to the button that opened it, then onClose runs.
  const close = () => dialog.current?.close();
  const apply = () => {
    const wrong = dialog.current?.querySelector<HTMLInputElement>('[aria-invalid="true"]');
    if (wrong) return wrong.focus();
    onApply(draft);
    close();
  };

  return (
    <dialog
      ref={dialog}
      className="filter-sheet"
      aria-labelledby="filter-sheet-title"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div className="filter-sheet__box">
        <header>
          <h2 id="filter-sheet-title">Filters</h2>
          <button type="button" onClick={close} aria-label="Close without applying">
            <X size={20} />
          </button>
        </header>
        <div className="filter-sheet__body">
          <ProductFilters
            values={draft}
            facets={preview.facets ?? facets}
            categories={categories}
            hideBrands={hideBrands}
            onChange={(changes) => setDraft((d) => ({ ...d, ...changes }))}
          />
        </div>
        <footer>
          <button type="button" className="btn btn--ghost" onClick={() => setDraft(NO_FILTERS)} disabled={!filterChips(draft).length}>
            Clear all
          </button>
          <button type="button" className="btn btn--primary" onClick={apply} aria-busy={counting}>
            Apply filters{!counting && preview.total !== undefined && ` (${preview.total.toLocaleString('en-IN')})`}
          </button>
        </footer>
      </div>
    </dialog>
  );
}
