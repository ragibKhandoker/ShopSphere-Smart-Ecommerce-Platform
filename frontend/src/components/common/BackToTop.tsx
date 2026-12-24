import { ArrowUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

/** Back to the top of the page, once it is scrolled about 400 px (the height of .to-top__mark, styles/toast.css). */
export default function BackToTop() {
  const mark = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);

  // An invisible strip along the first 400 px says when it leaves the screen: no scroll listener, and drawn again
  // only when the button comes or goes.
  useEffect(() => {
    if (!mark.current || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setVisible(!entry.isIntersecting));
    observer.observe(mark.current);
    return () => observer.disconnect();
  }, []);

  const toTop = (byKeyboard: boolean) => {
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: calm ? 'auto' : 'smooth' });
    // The button is about to hide: the keyboard goes on from the top of the page, not from nowhere.
    if (byKeyboard) document.querySelector<HTMLElement>('main')?.focus({ preventScroll: true });
  };

  return (
    <>
      <span ref={mark} className="to-top__mark" aria-hidden="true" />
      <button type="button" className={`to-top ${visible ? 'is-visible' : ''}`} onClick={(e) => toTop(e.detail === 0)} aria-label="Back to top" title="Back to top">
        <ArrowUp size={20} aria-hidden="true" />
      </button>
    </>
  );
}
