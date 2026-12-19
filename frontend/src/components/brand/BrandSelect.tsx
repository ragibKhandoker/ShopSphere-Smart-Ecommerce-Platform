import { Check, ChevronDown, Loader2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { BrandOption } from '../../types/brand.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import BrandLogo from './BrandLogo.tsx';

/** The brand of a product: one from the list, only a name (older products), or none (''). */
export interface ChosenBrand {
  id: string | null;
  name: string;
}

export const NO_BRAND: ChosenBrand = { id: null, name: '' };

interface BrandSelectProps {
  label: string;
  value: ChosenBrand;
  onChange: (brand: ChosenBrand) => void;
  /** Brands whose name contains the text; the first ones for ''. Keep it the same between renders. */
  search: (text: string) => Promise<BrandOption[]>;
  /** Not offered, e.g. the brand being deleted. */
  excludeId?: string;
  /** Offer "No brand" as well. */
  optional?: boolean;
  error?: string;
  disabled?: boolean;
}

const SEARCH_DELAY = 200;

/** Choosing one brand by typing part of its name: arrows move, Enter chooses, Escape closes. */
export default function BrandSelect({ label, value, onChange, search, excludeId, optional, error, disabled }: BrandSelectProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  /** What is typed; null while the chosen brand is shown. */
  const [text, setText] = useState<string | null>(null);
  const [found, setFound] = useState<BrandOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [active, setActive] = useState(0);

  const query = (text ?? '').trim();

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setProblem('');
    const timer = setTimeout(
      () => {
        search(query)
          .then((brands) => {
            if (cancelled) return;
            setFound(brands);
            setActive(0);
          })
          .catch((err) => !cancelled && setProblem(readApiError(err).message))
          .finally(() => !cancelled && setLoading(false));
      },
      query ? SEARCH_DELAY : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query, search, attempt]);

  // The first choice when nothing is typed: no brand (null).
  const options: (BrandOption | null)[] = [...(optional && !query ? [null] : []), ...found.filter((b) => b.id !== excludeId)];
  const optionId = (i: number) => `${id}-option-${i}`;

  useEffect(() => {
    if (open) list.current?.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);

  const close = () => {
    setOpen(false);
    setText(null);
  };
  const choose = (brand: BrandOption | null) => {
    onChange(brand ? { id: brand.id, name: brand.name } : NO_BRAND);
    close();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) setOpen(true);
      else if (options.length) setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length);
    } else if (e.key === 'Enter' && open) {
      // Chooses instead of sending the form. While loading, the list still shows the last search.
      e.preventDefault();
      if (!loading && !problem && active < options.length) choose(options[active]);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault(); // a dialog around it stays open
      e.stopPropagation();
      close();
    }
  };

  const note = error || (value.name && !value.id ? `“${value.name}” isn’t in the brand list, so it has no brand page.` : '');

  return (
    <div
      className={`pf-field brand-select ${error ? 'pf-field--error' : ''}`}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && close()}
    >
      <label className="pf-field__label" htmlFor={id}>
        {label} {optional && <span className="field__optional">(optional)</span>}
      </label>
      <div className="brand-select__box">
        <input
          ref={input}
          id={id}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && !loading && !problem && options.length ? optionId(active) : undefined}
          aria-invalid={Boolean(error)}
          aria-describedby={note ? `${id}-note` : undefined}
          value={text ?? value.name}
          placeholder={open ? 'Type a brand name' : optional ? 'No brand' : 'Choose a brand'}
          autoComplete="off"
          maxLength={40}
          disabled={disabled}
          onClick={() => {
            if (open) return;
            setOpen(true);
            input.current?.select();
          }}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
          }}
          onKeyDown={onKeyDown}
        />
        {value.name && !disabled ? (
          <button type="button" className="brand-select__clear" onClick={() => choose(null)} aria-label={`Remove ${value.name}`}>
            <X size={16} aria-hidden="true" />
          </button>
        ) : (
          <ChevronDown size={17} aria-hidden="true" />
        )}

        <div className="brand-select__list" hidden={!open}>
          {problem ? (
            <p role="alert">
              {problem}{' '}
              <button type="button" onClick={() => setAttempt((a) => a + 1)}>
                Try again
              </button>
            </p>
          ) : loading && !found.length ? (
            <p>
              <Loader2 size={15} className="spin" aria-hidden="true" /> Loading brands…
            </p>
          ) : !options.some(Boolean) ? (
            <p role="status">{query ? `No brand matches “${query}”` : 'There are no brands to choose from yet'}</p>
          ) : null}
          <ul id={`${id}-list`} ref={list} role="listbox" aria-label={label} aria-busy={loading}>
            {open &&
              !problem &&
              options.map((b, i) => {
                const selected = b ? b.id === value.id : !value.name;
                return (
                  <li
                    key={b?.id ?? 'none'}
                    id={optionId(i)}
                    role="option"
                    aria-selected={selected}
                    className={i === active ? 'is-active' : ''}
                    onMouseMove={() => i !== active && setActive(i)}
                    // Keeps the focus in the field; losing it would close the list before the click.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(b)}
                  >
                    {b && <BrandLogo name={b.name} logo={b.logo} size={28} />}
                    <span>{b ? b.name : 'No brand'}</span>
                    {b && !b.isActive && <small>Inactive</small>}
                    {selected && <Check size={16} aria-hidden="true" />}
                  </li>
                );
              })}
          </ul>
        </div>
      </div>
      {note && (
        <span id={`${id}-note`} className={error ? 'field__error' : 'pf-field__hint'} role={error ? 'alert' : undefined}>
          {note}
        </span>
      )}
    </div>
  );
}
