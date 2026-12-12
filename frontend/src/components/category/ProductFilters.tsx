import { Star } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import type { CategoryProducts } from '../../types/category.ts';
import { formatPrice } from '../../utils/format.js';

export interface FilterValues {
  minPrice: string;
  maxPrice: string;
  brand: string[];
  rating: string;
  inStock: boolean;
}

interface ProductFiltersProps {
  values: FilterValues;
  facets?: CategoryProducts['facets'];
  onChange: (changes: Partial<FilterValues>) => void;
}

const SHOWN_BRANDS = 8;
const digits = (v: string) => v.replace(/[^\d]/g, '').slice(0, 8);

// The filter panel of a category page. Every choice goes into the URL, and the server does
// the filtering, so a filtered page can be shared or reopened.
export default function ProductFilters({ values, facets, onChange }: ProductFiltersProps) {
  const group = useId();
  const [min, setMin] = useState(values.minPrice);
  const [max, setMax] = useState(values.maxPrice);
  const [priceError, setPriceError] = useState('');
  const [allBrands, setAllBrands] = useState(false);

  // "Clear all" or the Back button changed the price.
  useEffect(() => {
    setMin(values.minPrice);
    setMax(values.maxPrice);
    setPriceError('');
  }, [values.minPrice, values.maxPrice]);

  const applyPrice = (e: FormEvent) => {
    e.preventDefault();
    if (min && max && Number(min) > Number(max)) {
      setPriceError('The lowest price can’t be above the highest');
      return;
    }
    setPriceError('');
    onChange({ minPrice: min, maxPrice: max });
  };

  const isChosen = (name: string) => values.brand.some((b) => b.toLowerCase() === name.toLowerCase());
  const toggleBrand = (name: string) =>
    onChange({ brand: isChosen(name) ? values.brand.filter((b) => b.toLowerCase() !== name.toLowerCase()) : [...values.brand, name] });

  const brands = facets?.brands ?? [];
  // A chosen brand never hides behind "Show all".
  const shown = allBrands ? brands : brands.filter((b, i) => i < SHOWN_BRANDS || isChosen(b.name));

  return (
    <div className="filters">
      <fieldset>
        <legend>Price</legend>
        <form className="filters__price" onSubmit={applyPrice} noValidate>
          <input
            inputMode="numeric"
            value={min}
            onChange={(e) => setMin(digits(e.target.value))}
            placeholder="Min"
            aria-label="Lowest price in taka"
          />
          <span aria-hidden="true">–</span>
          <input
            inputMode="numeric"
            value={max}
            onChange={(e) => setMax(digits(e.target.value))}
            placeholder="Max"
            aria-label="Highest price in taka"
          />
          <button type="submit" className="btn btn--ghost btn--sm">
            Apply
          </button>
        </form>
        {priceError ? (
          <p className="field__error" role="alert">
            {priceError}
          </p>
        ) : (
          facets?.price && (
            <p className="filters__hint">
              {formatPrice(facets.price.min)} to {formatPrice(facets.price.max)} here
            </p>
          )
        )}
      </fieldset>

      <fieldset>
        <legend>Availability</legend>
        <label className="filters__check">
          <input type="checkbox" checked={values.inStock} onChange={(e) => onChange({ inStock: e.target.checked })} />
          <span>In stock only</span>
        </label>
      </fieldset>

      {brands.length > 0 && (
        <fieldset>
          <legend>Brand</legend>
          {shown.map((b) => (
            <label key={b.name} className="filters__check">
              <input type="checkbox" checked={isChosen(b.name)} onChange={() => toggleBrand(b.name)} />
              <span>{b.name}</span>
              <small>{b.count}</small>
            </label>
          ))}
          {brands.length > SHOWN_BRANDS && (
            <button type="button" className="filters__more" onClick={() => setAllBrands((a) => !a)} aria-expanded={allBrands}>
              {allBrands ? 'Show fewer' : `Show all ${brands.length} brands`}
            </button>
          )}
        </fieldset>
      )}

      <fieldset>
        <legend>Customer rating</legend>
        {['4.5', '4', '3'].map((r) => (
          <label key={r} className="filters__check">
            <input type="radio" name={group} checked={values.rating === r} onChange={() => onChange({ rating: r })} />
            <span className="filters__stars">
              <Star size={14} fill="currentColor" strokeWidth={0} aria-hidden="true" /> {r} and up
            </span>
          </label>
        ))}
        <label className="filters__check">
          <input type="radio" name={group} checked={!values.rating} onChange={() => onChange({ rating: '' })} />
          <span>Any rating</span>
        </label>
      </fieldset>
    </div>
  );
}
