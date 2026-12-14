import { Flame, History, Search, TrendingUp, X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';

/** The best ones get a flame. */
const HOT = 3;

interface KeywordOptionProps {
  id: string;
  keyword: string;
  icon: ReactNode;
  selected: boolean;
  onPick: (keyword: string) => void;
}

/** One search to make again. The focus stays in the box, so it can't be tabbed to. */
function KeywordOption({ id, keyword, icon, selected, onPick }: KeywordOptionProps) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) row.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);
  return (
    <div
      ref={row}
      id={id}
      role="option"
      aria-selected={selected}
      className={`history__option ${selected ? 'is-active' : ''}`}
      title={keyword}
      onClick={() => onPick(keyword)}
    >
      {icon}
      <span>{keyword}</span>
    </div>
  );
}

const Skeleton = () => (
  <div className="history__list" aria-hidden="true">
    {[60, 45, 70].map((width) => (
      <div key={width} className="history__option">
        <span className="skeleton skeleton--line" style={{ width: `${width}%` }} />
      </div>
    ))}
  </div>
);

interface SearchHistoryProps {
  recent: { keywords: string[]; loading: boolean; failed: boolean };
  popular: { keywords: string[]; loading: boolean };
  recentListId: string;
  popularListId: string;
  /** Of an option, counting the recent ones first and then the popular ones. */
  optionId: (index: number) => string;
  chosenAt: number;
  onPick: (keyword: string) => void;
  onRemove: (keyword: string) => void;
  onClear: () => void;
  onRetry: () => void;
}

/** What the search box offers before anything is typed: the visitor's last searches and the popular ones. */
export default function SearchHistory(props: SearchHistoryProps) {
  const { recent, popular, recentListId, popularListId, optionId, chosenAt, onPick, onRemove, onClear, onRetry } = props;
  const hasRecent = recent.keywords.length > 0;
  const hasPopular = popular.keywords.length > 0;

  if (!hasRecent && !hasPopular && !recent.loading && !recent.failed && !popular.loading) {
    return (
      <div className="suggestions__state">
        <History size={24} aria-hidden="true" />
        <strong>No recent searches yet</strong>
        <span>Search for a product or a brand, and you’ll find it here next time.</span>
      </div>
    );
  }

  return (
    <div className="history">
      <section className="history__section">
        <header className="history__head">
          <History size={16} aria-hidden="true" />
          <h2 id={`${recentListId}-title`}>Recent Searches</h2>
          {hasRecent && (
            <button type="button" className="history__clear" onClick={onClear} aria-label="Clear all recent searches">
              Clear All
            </button>
          )}
        </header>
        {hasRecent ? (
          // The remove buttons are next to the list, not in it: an option may not contain a button.
          <div className="history__rows">
            <div id={recentListId} className="history__list history__list--removable" role="listbox" aria-labelledby={`${recentListId}-title`}>
              {recent.keywords.map((keyword, i) => (
                <KeywordOption
                  key={keyword}
                  id={optionId(i)}
                  keyword={keyword}
                  icon={<Search size={16} aria-hidden="true" />}
                  selected={i === chosenAt}
                  onPick={onPick}
                />
              ))}
            </div>
            <div className="history__removes">
              {recent.keywords.map((keyword) => (
                <button key={keyword} type="button" onClick={() => onRemove(keyword)} aria-label={`Remove “${keyword}” from recent searches`}>
                  <X size={16} aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        ) : recent.failed ? (
          <p className="history__note" role="alert">
            Couldn’t load your recent searches.{' '}
            <button type="button" onClick={onRetry}>
              Try again
            </button>
          </p>
        ) : recent.loading ? (
          <Skeleton />
        ) : (
          <p className="history__note">Nothing yet. Your searches will show up here.</p>
        )}
      </section>

      {(hasPopular || popular.loading) && (
        <section className="history__section">
          <header className="history__head history__head--popular">
            <TrendingUp size={16} aria-hidden="true" />
            <h2 id={`${popularListId}-title`}>Popular Searches</h2>
          </header>
          {hasPopular ? (
            <div id={popularListId} className="history__list" role="listbox" aria-labelledby={`${popularListId}-title`}>
              {popular.keywords.map((keyword, i) => (
                <KeywordOption
                  key={keyword}
                  id={optionId(recent.keywords.length + i)}
                  keyword={keyword}
                  icon={i < HOT ? <Flame size={16} className="history__hot" aria-hidden="true" /> : <TrendingUp size={16} aria-hidden="true" />}
                  selected={recent.keywords.length + i === chosenAt}
                  onPick={onPick}
                />
              ))}
            </div>
          ) : (
            <Skeleton />
          )}
        </section>
      )}
    </div>
  );
}
