import { Loader2, Plus, Search, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { readApiError } from '../../utils/accountValidation.ts';

interface SearchPickerProps<T extends { id: string }> {
  /** In the plural: "products". */
  things: string;
  value: T[];
  onChange: (chosen: T[]) => void;
  /** Must stay the same function. The details are only shown in the list of what was found. */
  search: (text: string) => Promise<{ item: T; detail: string }[]>;
  nameOf: (item: T) => string;
  photo: (item: T, size: number) => ReactNode;
  disabled?: boolean;
}

// Search for something and add it to a list, one by one.
export default function SearchPicker<T extends { id: string }>({ things, value, onChange, search, nameOf, photo, disabled = false }: SearchPickerProps<T>) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<{ item: T; detail: string }[] | null>(null);
  const [error, setError] = useState('');
  const query = text.trim();

  useEffect(() => {
    setFound(null);
    setError('');
    if (query.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      search(query)
        .then((items) => !cancelled && setFound(items))
        .catch((err) => !cancelled && setError(readApiError(err).message));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, search]);

  const chosen = new Set(value.map((v) => v.id));

  return (
    <div className="promo-picker">
      {value.length > 0 && (
        <ul className="promo-picker__chosen" aria-label={`Chosen ${things}`}>
          {value.map((v) => (
            <li key={v.id}>
              {photo(v, 32)}
              <span>{nameOf(v)}</span>
              <button type="button" onClick={() => onChange(value.filter((x) => x.id !== v.id))} disabled={disabled} aria-label={`Remove ${nameOf(v)}`}>
                <X size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="seller-search">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          // Enter would send the whole form.
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          placeholder={`Search ${things} to add`}
          aria-label={`Search ${things} to add`}
          maxLength={80}
          disabled={disabled}
        />
      </div>

      <div role="status">
        {error ? (
          <p className="field__error">{error}</p>
        ) : query.length < 2 ? null : !found ? (
          <p className="promo-picker__note">
            <Loader2 size={14} className="spin" aria-hidden="true" /> Searching…
          </p>
        ) : (
          found.length === 0 && (
            <p className="promo-picker__note">
              No {things} match “{query}”.
            </p>
          )
        )}
      </div>
      {found && found.length > 0 && (
        <ul className="promo-picker__found" aria-label={`Found ${things}`}>
          {found.map(({ item, detail }) => (
            <li key={item.id}>
              <button type="button" onClick={() => onChange([...value, item])} disabled={disabled || chosen.has(item.id)}>
                {photo(item, 36)}
                <span>
                  {nameOf(item)}
                  <small>{detail}</small>
                </span>
                {chosen.has(item.id) ? <em>Added</em> : <Plus size={16} aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
