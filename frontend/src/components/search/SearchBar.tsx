import { ChevronDown, LoaderCircle, Search, SearchX, Sparkles, WifiOff, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FocusEvent, type FormEvent, type KeyboardEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useCategories } from '../../context/CategoryContext.tsx';
import usePopularSearches from '../../hooks/usePopularSearches.ts';
import useRecentSearches from '../../hooks/useRecentSearches.ts';
import useSearchSuggestions, { MIN_SEARCH } from '../../hooks/useSearchSuggestions.ts';
import useSemanticSuggestions from '../../hooks/useSemanticSuggestions.ts';
import useSmartSearch from '../../hooks/useSmartSearch.ts';
import { categoryUrl, optionLabel } from '../../utils/categories.ts';
import SearchHistory from './SearchHistory.tsx';
import SmartSuggestions from './SmartSuggestions.tsx';
import SuggestionOption from './SuggestionOption.tsx';

/** Space kept under the list, and the least it gets. */
const BOTTOM_GAP = 12;
const MIN_HEIGHT = 160;

/**
 * The search box of the header. Until something is typed it offers the visitor's recent searches and the
 * popular ones; while typing it suggests products.
 *
 * Arrows choose an option, Tab puts its name in the box, Enter searches for it (or for what is typed),
 * Delete removes a chosen recent search, Escape closes the list. The focus stays in the box: the chosen
 * option is told to screen readers with aria-activedescendant.
 *
 * Smart search (the ✦ switch, docs/SEMANTIC_SEARCH.md): searches by meaning ("comfortable shoes for walking"). While
 * typing it suggests popular searches and products found by meaning; Enter opens /shop?q=...&mode=smart.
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
  /** Typed in since the last search. Until then the box offers other searches, not products for the same one. */
  const [edited, setEdited] = useState(false);
  /** The key of the chosen option, so it stays chosen (or not) when the list changes. */
  const [chosenKey, setChosenKey] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const windowLeft = useRef(false);
  const listId = useId();

  const smart = useSmartSearch();
  const typed = query.trim();
  const showPanel = open && edited && typed.length >= MIN_SEARCH;
  const showHistory = open && !showPanel;
  const keyword = useSearchSuggestions(query, category, showPanel && !smart.on);
  const meaning = useSemanticSuggestions(query, showPanel && smart.on);
  const { items, search, loading, failed, retry } = smart.on
    ? { items: meaning.products, search: meaning.search, loading: meaning.loading, failed: meaning.failed, retry: meaning.retry }
    : keyword;
  const smartQueries = smart.on ? meaning.queries : [];
  const recent = useRecentSearches(showHistory);
  const popular = usePopularSearches(showHistory);
  const showList = showPanel && items.length + smartQueries.length > 0;

  // What the arrow keys go through. Smart search: the suggested searches first, then the products.
  const options = showList
    ? [...smartQueries.map((q) => ({ key: `query:${q.text}`, text: q.text })), ...items.map((p) => ({ key: p.id, text: p.title }))]
    : showHistory
      ? [
          ...recent.keywords.map((text) => ({ key: `recent:${text}`, text })),
          ...popular.keywords.map((text) => ({ key: `popular:${text}`, text })),
        ]
      : [];
  const chosenAt = options.findIndex((o) => o.key === chosenKey);
  const optionId = (i: number) => `${listId}-${i}`;
  const recentListId = `${listId}-recent`;
  const popularListId = `${listId}-popular`;
  const openLists = showList
    ? listId
    : showHistory
      ? [recent.keywords.length && recentListId, popular.keywords.length && popularListId].filter(Boolean).join(' ')
      : '';

  const close = () => {
    setOpen(false);
    setChosenKey('');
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
    setEdited(false);
  }, [params, searched, wanted]);
  useEffect(close, [location]);

  // The list ends above the bottom of the screen, or above the on-screen keyboard.
  useEffect(() => {
    if (!open) return;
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
  }, [open]);

  // Losing the focus closes the list (onBlur below). Some touch browsers keep it when the page is tapped.
  useEffect(() => {
    if (!open) return;
    const onPress = (e: PointerEvent) => {
      if (!form.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('pointerdown', onPress);
    return () => document.removeEventListener('pointerdown', onPress);
  }, [open]);

  const searchFor = (text: string, inCategory = category) => {
    leave();
    if (text) recent.add(text);
    const chosen = categories.find((c) => c.slug === inCategory);
    // Only a category, nothing typed: open its page.
    if (chosen && !text) return navigate(categoryUrl(chosen));
    const next = new URLSearchParams();
    if (text) next.set('q', text);
    if (inCategory) next.set('category', inCategory);
    // Smart search: results by meaning (docs/SEMANTIC_SEARCH.md).
    if (text && smart.on) next.set('mode', 'smart');
    navigate(`/shop${next.toString() ? `?${next}` : ''}`);
  };

  /** A recent or popular search: in the whole shop, as it may find nothing in the category shown now. */
  const searchAgain = (text: string) => {
    setQuery(text);
    setCategory('');
    searchFor(text, '');
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const chosen = options[chosenAt]?.text;
    if (chosen && showHistory) return searchAgain(chosen);
    const text = chosen ?? typed;
    setQuery(text);
    searchFor(text);
  };

  const removeRecent = (text: string) => {
    recent.remove(text);
    input.current?.focus(); // the button that had it is gone
  };

  /** Moving on to another control of the box keeps the list open, so its buttons can be reached with Tab. */
  const onBlur = (e: FocusEvent) => {
    const next = e.relatedTarget;
    if (next && form.current?.contains(next) && next.tagName !== 'SELECT') return;
    // Another window came to the front: coming back gives the focus back, which shouldn't open the list.
    windowLeft.current = document.activeElement === input.current;
    close();
  };

  const onFocus = () => {
    if (!windowLeft.current) setOpen(true);
    windowLeft.current = false;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // Keys that belong to an input method (Bangla, Chinese...) choosing a character.
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!open) {
        if (e.key === 'ArrowUp') return;
        e.preventDefault();
        return setOpen(true);
      }
      if (!options.length) return;
      e.preventDefault();
      // -1 is the box itself: after the last one and before the first one.
      const places = options.length + 1;
      const next = ((chosenAt + 1 + (e.key === 'ArrowDown' ? 1 : -1) + places) % places) - 1;
      setChosenKey(options[next]?.key ?? '');
    } else if (e.key === 'Tab' && !e.shiftKey && chosenAt >= 0) {
      e.preventDefault();
      setQuery(options[chosenAt].text);
      setEdited(true);
      close();
    } else if (e.key === 'Delete' && showHistory && chosenAt >= 0 && chosenAt < recent.keywords.length) {
      e.preventDefault();
      setChosenKey(chosenAt + 1 < recent.keywords.length ? options[chosenAt + 1].key : '');
      recent.remove(options[chosenAt].text);
    }
  };

  /** Also from the buttons in the list. */
  const onEscape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !open || e.nativeEvent.isComposing) return;
    // Without this the browser empties the box as well.
    e.preventDefault();
    input.current?.focus();
    close();
  };

  return (
    <form ref={form} className="search-bar" data-tour="search" role="search" onSubmit={onSubmit} onBlur={onBlur} onKeyDown={onEscape}>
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
      <Search className="search-bar__icon" size={18} aria-hidden="true" />
      <input
        ref={input}
        className="search-bar__input"
        type="search"
        placeholder={smart.on ? 'Describe what you need, e.g. comfortable shoes for walking' : 'Search products and brands'}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setEdited(true);
          setChosenKey('');
          setOpen(true);
        }}
        onClick={() => setOpen(true)}
        onKeyDown={onKeyDown}
        onFocus={onFocus}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        enterKeyHint="search"
        role="combobox"
        aria-label="Search products"
        aria-autocomplete="list"
        aria-expanded={openLists !== ''}
        aria-controls={openLists || undefined}
        aria-activedescendant={chosenAt >= 0 ? optionId(chosenAt) : undefined}
      />
      {showPanel && loading && <LoaderCircle className="search-bar__spinner" size={18} aria-hidden="true" />}
      {query && (
        <button
          type="button"
          className="search-bar__clear"
          aria-label="Clear the search box"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            setQuery('');
            setChosenKey('');
            input.current?.focus();
            setOpen(true);
          }}
        >
          <X size={16} aria-hidden="true" />
        </button>
      )}
      {smart.available && (
        <button
          type="button"
          className={`search-bar__smart${smart.on ? ' is-on' : ''}`}
          aria-pressed={smart.on}
          title={smart.on ? 'Smart search is on: searches by meaning. Click for keyword search.' : 'Turn on Smart search: describe what you need in your own words'}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            smart.setOn(!smart.on);
            input.current?.focus();
          }}
        >
          <Sparkles size={15} aria-hidden="true" />
          <span className="search-bar__smart-label">AI</span>
          <span className="sr-only">{smart.on ? 'Smart search on' : 'Smart search off'}</span>
        </button>
      )}
      <button className="search-bar__btn" type="submit">
        Search
      </button>

      <p className="sr-only" role="status">
        {showPanel && !loading && !failed && (options.length ? `${options.length} suggestions. Use the arrow keys to choose one.` : 'No suggestions')}
        {showHistory &&
          options.length > 0 &&
          `${recent.keywords.length} recent and ${popular.keywords.length} popular searches. Use the arrow keys to choose one${recent.keywords.length ? ', and Delete to remove a recent one' : ''}.`}
      </p>

      {open && (
        // Pressing the mouse in here must not take the focus from the box: that would close the list.
        <div ref={panel} className="suggestions" onMouseDown={(e) => e.preventDefault()}>
          {showHistory ? (
            <>
              <SearchHistory
                recent={recent}
                popular={popular}
                recentListId={recentListId}
                popularListId={popularListId}
                optionId={optionId}
                chosenAt={chosenAt}
                onPick={searchAgain}
                onRemove={removeRecent}
                onClear={() => {
                  recent.clear();
                  input.current?.focus();
                }}
                onRetry={recent.retry}
              />
              {options.length > 0 && (
                <div className="suggestions__foot suggestions__foot--keys" aria-hidden="true">
                  <span className="suggestions__keys">
                    <kbd>↑</kbd>
                    <kbd>↓</kbd> choose <kbd>Enter</kbd> search{' '}
                    {recent.keywords.length > 0 && (
                      <>
                        <kbd>Del</kbd> remove{' '}
                      </>
                    )}
                    <kbd>Esc</kbd> close
                  </span>
                </div>
              )}
            </>
          ) : (
            <>
              {showList && smart.on ? (
                <SmartSuggestions
                  listId={listId}
                  queries={smartQueries}
                  products={items}
                  search={search}
                  optionId={optionId}
                  chosenAt={chosenAt}
                  onPick={(text) => {
                    setQuery(text);
                    searchFor(text);
                  }}
                  onOpen={leave}
                />
              ) : showList ? (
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
                  <span>
                    {failed
                      ? 'Check your connection. You can still press Search.'
                      : smart.on
                        ? 'Try describing it another way, or press Search to see every result.'
                        : 'Check the spelling, or try a shorter or more general word.'}
                  </span>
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
                    {smart.on ? <Sparkles size={15} aria-hidden="true" /> : <Search size={15} aria-hidden="true" />}
                    <span>
                      {smart.on ? 'Smart search' : 'See all results'} for “{typed}”
                    </span>
                  </button>
                  <span className="suggestions__keys" aria-hidden="true">
                    <kbd>↑</kbd>
                    <kbd>↓</kbd> choose <kbd>Tab</kbd> complete <kbd>Enter</kbd> search
                  </span>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </form>
  );
}
