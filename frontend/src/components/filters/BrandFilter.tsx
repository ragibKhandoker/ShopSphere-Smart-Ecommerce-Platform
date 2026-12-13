import { Search } from 'lucide-react';
import { useState } from 'react';
import type { ProductFacets } from '../../types/filters.ts';
import FilterOption from './FilterOption.tsx';

interface BrandFilterProps {
  brands: ProductFacets['brands'];
  chosen: string[];
  onChange: (brands: string[]) => void;
}

const SHOWN = 8;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export default function BrandFilter({ brands, chosen, onChange }: BrandFilterProps) {
  const [all, setAll] = useState(false);
  const [search, setSearch] = useState('');

  const isChosen = (name: string) => chosen.some((b) => same(b, name));
  const toggle = (name: string) => onChange(isChosen(name) ? chosen.filter((b) => !same(b, name)) : [...chosen, name]);

  // A chosen brand the other filters leave nothing of stays in the list, so it can be taken off again.
  const listed = [...brands, ...chosen.filter((c) => !brands.some((b) => same(b.name, c))).map((name) => ({ name, count: 0 }))];
  const wanted = search.trim().toLowerCase();
  const matches = listed.filter((b) => b.name.toLowerCase().includes(wanted));
  // Nor does a chosen brand hide behind "Show all".
  const shown = all || wanted ? matches : matches.filter((b, i) => i < SHOWN || isChosen(b.name));

  return (
    <>
      {listed.length > SHOWN && (
        <div className="filters__search">
          <Search size={15} aria-hidden="true" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find a brand" aria-label="Find a brand" />
        </div>
      )}
      <div className={all || wanted ? 'filters__scroll' : undefined}>
        {shown.map((b) => (
          <FilterOption key={b.name.toLowerCase()} checked={isChosen(b.name)} count={b.count} onChange={() => toggle(b.name)}>
            {b.name}
          </FilterOption>
        ))}
      </div>
      {!shown.length && <p className="filters__hint">{wanted ? 'No brand with that name here' : 'No brands to show'}</p>}
      {!wanted && listed.length > SHOWN && (
        <button type="button" className="filters__more" onClick={() => setAll((a) => !a)} aria-expanded={all}>
          {all ? 'Show fewer' : `Show all ${listed.length} brands`}
        </button>
      )}
    </>
  );
}
