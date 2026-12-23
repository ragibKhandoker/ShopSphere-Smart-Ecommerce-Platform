import type { SearchSuggestion, SemanticSuggestion } from '@shopsphere/shared';
import { Sparkles, TrendingUp } from 'lucide-react';
import { useEffect, useRef } from 'react';
import SuggestionOption from './SuggestionOption.tsx';

interface SmartSuggestionsProps {
  listId: string;
  /** Popular searches that fit what is typed. */
  queries: SemanticSuggestion[];
  /** Products found by meaning. */
  products: SearchSuggestion[];
  search: string;
  optionId: (i: number) => string;
  /** Index in queries + products, -1 for none. */
  chosenAt: number;
  onPick: (text: string) => void;
  onOpen: () => void;
}

function QueryOption({ id, text, selected, onPick }: { id: string; text: string; selected: boolean; onPick: (text: string) => void }) {
  const row = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (selected) row.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  return (
    <button ref={row} id={id} type="button" role="option" aria-selected={selected} tabIndex={-1} className={`smart-query${selected ? ' is-active' : ''}`} onClick={() => onPick(text)}>
      <TrendingUp size={15} aria-hidden="true" />
      <span>{text}</span>
    </button>
  );
}

/**
 * The list under the search box in Smart search (docs/SEMANTIC_SEARCH.md): searches to try, then the products whose
 * meaning fits best. One listbox, so the arrow keys go through both; the focus stays in the box.
 */
export default function SmartSuggestions({ listId, queries, products, search, optionId, chosenAt, onPick, onOpen }: SmartSuggestionsProps) {
  return (
    <div id={listId} className="suggestions__list smart-suggestions" role="listbox" aria-label="Smart search suggestions">
      {queries.length > 0 && (
        <div role="group" aria-label="Popular searches">
          <p className="smart-suggestions__title" aria-hidden="true">
            Popular searches
          </p>
          {queries.map((q, i) => (
            <QueryOption key={q.text} id={optionId(i)} text={q.text} selected={i === chosenAt} onPick={onPick} />
          ))}
        </div>
      )}
      {products.length > 0 && (
        <div role="group" aria-label="Products that match the meaning">
          <p className="smart-suggestions__title" aria-hidden="true">
            <Sparkles size={13} /> Best matches
          </p>
          {products.map((product, i) => {
            const at = queries.length + i;
            return <SuggestionOption key={product.id} id={optionId(at)} product={product} search={search} selected={at === chosenAt} onOpen={onOpen} />;
          })}
        </div>
      )}
    </div>
  );
}
