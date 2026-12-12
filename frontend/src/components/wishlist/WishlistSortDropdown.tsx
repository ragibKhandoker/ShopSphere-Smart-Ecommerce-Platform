import type { WishlistQuery } from '../../types/wishlist.ts';

/** `value` is what the page's address shows (?sort=price-asc); '' is the default. */
export const WISHLIST_SORTS: { value: string; label: string; query: WishlistQuery }[] = [
  { value: '', label: 'Recently added', query: { sortBy: 'addedAt', sortOrder: 'desc' } },
  { value: 'oldest', label: 'Oldest added', query: { sortBy: 'addedAt', sortOrder: 'asc' } },
  { value: 'name-asc', label: 'Name: A to Z', query: { sortBy: 'name', sortOrder: 'asc' } },
  { value: 'name-desc', label: 'Name: Z to A', query: { sortBy: 'name', sortOrder: 'desc' } },
  { value: 'price-asc', label: 'Price: low to high', query: { sortBy: 'price', sortOrder: 'asc' } },
  { value: 'price-desc', label: 'Price: high to low', query: { sortBy: 'price', sortOrder: 'desc' } },
  { value: 'discount', label: 'Highest discount', query: { sortBy: 'discount', sortOrder: 'desc' } },
  { value: 'rating', label: 'Highest rated', query: { sortBy: 'rating', sortOrder: 'desc' } },
];

export default function WishlistSortDropdown({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <label className="shop__sort">
      <span>Sort by</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {WISHLIST_SORTS.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
    </label>
  );
}
