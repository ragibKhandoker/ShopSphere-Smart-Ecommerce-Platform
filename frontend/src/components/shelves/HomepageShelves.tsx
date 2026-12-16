import type { Shelf, ShelfKey } from '../../types/homepage.ts';
import { SHELVES } from '../../utils/homepage.ts';
import ProductShelf from './ProductShelf.tsx';

export interface ShelvesState {
  shelves: Record<ShelfKey, Shelf> | null;
  loading: boolean;
  error: string;
  clockOffset: number;
  retry: () => void;
}

interface HomepageShelvesProps {
  state: ShelvesState;
  /** Which shelves, in this order: the homepage puts banners between them. */
  keys: ShelfKey[];
  /**
   * When the whole request failed: this group's first shelf shows the one error and Try again, and
   * every other shelf stays out of the way, instead of six identical errors.
   */
  showsError?: boolean;
}

/** Some of the homepage's shelves, all from one request (hooks/useHomepageShelves.ts). */
export default function HomepageShelves({ state, keys, showsError = false }: HomepageShelvesProps) {
  return (
    <>
      {keys.map((key, i) =>
        state.error && !(showsError && i === 0) ? null : (
        <ProductShelf
          key={key}
          config={SHELVES[key]}
          shelf={state.shelves?.[key] ?? null}
          loading={state.loading}
          error={state.error}
          clockOffset={state.clockOffset}
          onRetry={state.retry}
        />
        ),
      )}
    </>
  );
}
