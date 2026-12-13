import { ChevronDown, LoaderCircle, Search, SearchX, WifiOff } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useCategories } from '../../context/CategoryContext.tsx';
import useSearchSuggestions, { MIN_SEARCH } from '../../hooks/useSearchSuggestions.ts';
import { categoryUrl, optionLabel } from '../../utils/categories.ts';
import SuggestionOption from './SuggestionOption.tsx';

/** Space kept under the list, and the least it gets. */
const BOTTOM_GAP = 12;
const MIN_HEIGHT = 160;

/**
 * The search box of the header, with products suggested while typing.
 *
 * Arrows choose a suggestion, Tab puts its name in the box, Enter searches for it (or for what is typed),
 * Escape closes the list. The focus never leaves the box: the chosen one is told to screen readers with
 * aria-activedescendant.
 */
export default function SearchBar() {
  const navigate = useNavigate();
  const location = useLocation();
  const { categories } = useCategories();
  const [params] = useSearchParams();

  // The shop's filter can hold several categories ("phones,audio"); this box shows one, or all.
  const searched = params.get('q') || '';
  const inUrl = params.get('category') || '';
  const wanted = inUrl.includes(',') ? '' : inUrl;
  const [query, setQuery] = useState(searched);
  const [category, setCategory] = useState(wanted);
  const [open, setOpen] = useState(false);
  /** The id of the chosen product, so it stays chosen (or not) when the list changes. */
  const [chosenId, setChosenId] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const listId = useId();

  const { items, search, loading, failed, retry } = useSearchSuggestions(query, category, open);
  const typed = query.trim();
  const showPanel = open && typed.length >= MIN_SEARCH;
  const showList = showPanel && items.length > 0;
  const chosenAt = showList ? items.findIndex((p) => p.id === chosenId) : -1;
  const optionId = (i: number) => `${listId}-${i}`;

  const close = () => {
    setOpen(false);
    setChosenId('');
  };

  /** Leaving for another page: the on-screen keyboard would cover it. */
  const leave = () => {
    close();
    if (window.matchMedia('(pointer: coarse)').matches) input.current?.blur();
  };

  // Keep the search box in sync when the URL changes (e.g. clicking a category link).
  useEffect(() => {
    setQuery(searched);
    setCategory(wanted);
  }, [params, searched, wanted]);
  useEffect(close, [location]);

  // The list ends above the bottom of the screen, or above the on-screen keyboard.
  useEffect(() => {
    if (!showPanel) return;
    const view = window.visualViewport;
    const fit = () => {
      const top = panel.current?.getBoundingClientRect().top ?? 0;
      const bottom = view ? view.offsetTop + view.height : window.innerHeight;
      panel.current?.style.setProperty('--room', `${Math.max(MIN_HEIGHT, bottom - top - BOTTOM_GAP)}px`);
    };
    fit();
    const target = view ?? window;
    target.addEventListener('resize', fit);
    window.addEventListener('scroll', fit, { passive: true });
    return () => {
      target.removeEventListener('resize', fit);
      window.removeEventListener('scroll', fit);
    };
  }, [showPanel]);

  const searchFor = (text: string) => {
    leave();
    const chosen = categories.find((c) => c.slug === category);
    // Only a category, nothing typed: open its page.
    if (chosen && !text) return navigate(categoryUrl(chosen));
    const next = new URLSearchParams();
    if (text) next.set('q', text);
    if (category) next.set('category', category);
    navigate(`/shop${next.toString() ? `?${next}` : ''}`);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const text = items[chosenAt]?.title ?? typed;
    setQuery(text);
    searchFor(text);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Keys that belong to an input method (Bangla, Chinese...) choosing a character.
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!showPanel) {
        if (e.key === 'ArrowUp' || typed.length < MIN_SEARCH) return;
        e.preventDefault();
        return setOpen(true);
      }
      if (!items.length) return;
      e.preventDefault();
      // -1 is the box itself: after the last one and before the first one.
      const places = items.length + 1;
      const next = ((chosenAt + 1 + (e.key === 'ArrowDown' ? 1 : -1) + places) % places) - 1;
      setChosenId(items[next]?.id ?? '');
    } else if (e.key === 'Tab' && !e.shiftKey && chosenAt >= 0) {
      e.preventDefault();
      setQuery(items[chosenAt].title);
      close();
    } else if (e.key === 'Escape' && showPanel) {
      // Without this the browser empties the box as well.
      e.preventDefault();
      close();
    }
  };

  return (
    <form className="search-bar" role="search" onSubmit={onSubmit}>
      <label className="search-bar__category">
        <span className="sr-only">Category</span>
        <select value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All Categories</option>
          {categories.map((c) => (
            <option key={c.slug} value={c.slug}>
              {optionLabel(c.name, c.level)}
            </option>
          ))}
        </select>
        <ChevronDown size={16} aria-hidden="true" />
      </label>
      <input
        ref={input}
        className="search-bar__input"
        type="search"
        placeholder="Search products and brands"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setChosenId('');
          setOpen(true);
        }}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        onBlur={close}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
        role="combobox"
        aria-label="Search products"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={showList ? listId : undefined}
        aria-activedescendant={chosenAt >= 0 ? optionId(chosenAt) : undefined}
      />
      {showPanel && loading && <LoaderCircle className="search-bar__spinner" size={18} aria-hidden="true" />}
      <button className="search-bar__btn" type="submit">
        Search
      </button>

      <p className="sr-only" role="status">
        {showPanel && !loading && !failed && (items.length ? `${items.length} suggestions. Use the arrow keys to choose one.` : 'No suggestions')}
      </p>

      {showPanel && (
        // Pressing the mouse in here must not take the focus from the box: that would close the list.
        <div ref={panel} className="suggestions" onMouseDown={(e) => e.preventDefault()}>
          {showList ? (
            <div id={listId} className="suggestions__list" role="listbox" aria-label="Suggested products">
              {items.map((product, i) => (
                <SuggestionOption key={product.id} id={optionId(i)} product={product} search={search} selected={i === chosenAt} onOpen={leave} />
              ))}
            </div>
          ) : loading ? (
            <div className="suggestions__list" aria-hidden="true">
              {[70, 55, 80, 60].map((width) => (
                <div key={width} className="suggestion">
                  <span className="suggestion__image skeleton" />
                  <span className="suggestion__text">
                    <span className="skeleton skeleton--line" style={{ width: `${width}%` }} />
                    <span className="skeleton skeleton--line" style={{ width: '30%' }} />
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="suggestions__state" role={failed ? 'alert' : undefined}>
              {failed ? <WifiOff size={22} aria-hidden="true" /> : <SearchX size={22} aria-hidden="true" />}
              <strong>{failed ? 'Couldn’t load suggestions' : `No products match “${search}”`}</strong>
              <span>{failed ? 'Check your connection. You can still press Search.' : 'Check the spelling, or try a shorter or more general word.'}</span>
              {failed && (
                <button type="button" className="btn btn--ghost btn--sm" tabIndex={-1} onClick={retry}>
                  Try again
                </button>
              )}
            </div>
          )}
          {showList && (
            <div className="suggestions__foot">
              <button type="button" tabIndex={-1} onClick={() => searchFor(typed)}>
                <Search size={15} aria-hidden="true" />
                <span>See all results for “{typed}”</span>
              </button>
              <span className="suggestions__keys" aria-hidden="true">
                <kbd>↑</kbd>
                <kbd>↓</kbd> choose <kbd>Tab</kbd> complete <kbd>Enter</kbd> search
              </span>
            </div>
          )}
        </div>
      )}
    </form>
  );
}
