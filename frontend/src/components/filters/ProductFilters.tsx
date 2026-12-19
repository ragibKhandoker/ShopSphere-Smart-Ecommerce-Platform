import { useId } from 'react';
import type { CategoryNode } from '../../types/category.ts';
import type { FilterValues, ProductFacets } from '../../types/filters.ts';
import { DEAL_LABELS, RATINGS, STOCK_LABELS, keysOf } from '../../utils/productFilters.ts';
import Rating from '../product/Rating.jsx';
import BrandFilter from './BrandFilter.tsx';
import CategoryFilter from './CategoryFilter.tsx';
import FilterOption from './FilterOption.tsx';
import FilterSection from './FilterSection.tsx';
import PriceFilter from './PriceFilter.tsx';

interface ProductFiltersProps {
  values: FilterValues;
  /** Missing until the first answer. */
  facets?: ProductFacets;
  /** The categories to choose from; none: no category filter. */
  categories: CategoryNode[];
  /** No brand filter. */
  hideBrands?: boolean;
  onChange: (changes: Partial<FilterValues>) => void;
}

const toggled = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

/** The filter panel of the shop, the category pages and the brand pages. The server does the filtering and the counting. */
export default function ProductFilters({ values, facets, categories, hideBrands, onChange }: ProductFiltersProps) {
  const ratingGroup = useId();

  if (!facets) {
    return (
      <div className="filters filters--loading" aria-busy="true" aria-label="Loading filters">
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} className="skeleton skeleton--line" style={{ width: i % 4 ? `${90 - (i % 3) * 15}%` : '40%' }} />
        ))}
      </div>
    );
  }

  return (
    <div className="filters">
      {categories.length > 0 && (
        <FilterSection title="Category" active={values.category.length} onClear={() => onChange({ category: [] })}>
          <CategoryFilter
            nodes={categories}
            counts={new Map(facets.categories.map((c) => [c.slug, c.count]))}
            chosen={values.category}
            onChange={(category) => onChange({ category })}
          />
        </FilterSection>
      )}

      <FilterSection title="Price" active={values.minPrice || values.maxPrice ? 1 : 0} onClear={() => onChange({ minPrice: '', maxPrice: '' })}>
        <PriceFilter
          min={values.minPrice}
          max={values.maxPrice}
          range={facets.price}
          onChange={(minPrice, maxPrice) => onChange({ minPrice, maxPrice })}
        />
      </FilterSection>

      {!hideBrands && (
        <FilterSection title="Brand" active={values.brand.length} onClear={() => onChange({ brand: [] })}>
          <BrandFilter brands={facets.brands} chosen={values.brand} onChange={(brand) => onChange({ brand })} />
        </FilterSection>
      )}

      <FilterSection title="Customer rating" active={values.rating ? 1 : 0} onClear={() => onChange({ rating: '' })}>
        {RATINGS.map((r) => (
          <FilterOption
            key={r}
            radio={ratingGroup}
            checked={values.rating === r}
            count={facets.ratings.find((x) => String(x.rating) === r)?.count}
            onChange={() => onChange({ rating: r })}
          >
            <span className="filters__stars">
              <Rating value={Number(r)} count={undefined} size={15} /> &amp; up
            </span>
          </FilterOption>
        ))}
      </FilterSection>

      <FilterSection title="Availability" active={values.stock.length} onClear={() => onChange({ stock: [] })}>
        {keysOf(STOCK_LABELS).map((s) => (
          <FilterOption key={s} checked={values.stock.includes(s)} count={facets.stock[s]} onChange={() => onChange({ stock: toggled(values.stock, s) })}>
            {STOCK_LABELS[s]}
          </FilterOption>
        ))}
      </FilterSection>

      <FilterSection title="Deals & offers" active={values.deal.length} onClear={() => onChange({ deal: [] })}>
        {keysOf(DEAL_LABELS).map((d) => (
          <FilterOption key={d} checked={values.deal.includes(d)} count={facets.deals[d]} onChange={() => onChange({ deal: toggled(values.deal, d) })}>
            {DEAL_LABELS[d]}
          </FilterOption>
        ))}
      </FilterSection>
    </div>
  );
}
