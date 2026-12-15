import { Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

/** How long typing has to pause before the list is searched. */
const DEBOUNCE_MS = 400;

interface NotificationSearchProps {
  /** The search the list shows now. */
  value: string;
  onSearch: (text: string) => void;
}

/** Searches titles and messages while typing (after a short pause), or at once with Enter. */
export default function NotificationSearch({ value, onSearch }: NotificationSearchProps) {
  const [text, setText] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The latest callback, without restarting the pause when the page re-renders.
  const search = useRef(onSearch);
  search.current = onSearch;
  const shown = useRef(value);
  shown.current = value;

  // Cleared elsewhere, or the browser's back button.
  useEffect(() => setText(value), [value]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const send = (next: string) => {
    clearTimeout(timer.current);
    if (next.trim() !== shown.current) search.current(next.trim());
  };

  return (
    <form
      className="seller-search ntf-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        send(text);
      }}
    >
      <Search size={16} aria-hidden="true" />
      <input
        type="search"
        placeholder="Search notifications or an order number"
        aria-label="Search notifications by title or description"
        value={text}
        maxLength={80}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => send(next), DEBOUNCE_MS);
        }}
      />
      {text && (
        <button
          type="button"
          className="seller-search__clear"
          aria-label="Clear search"
          onClick={() => {
            setText('');
            send('');
          }}
        >
          <X size={15} />
        </button>
      )}
    </form>
  );
}
