import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]';

/** Something else is on top and has the keyboard: a dialog, or the site tour, which opens the cart itself. */
const covered = () => Boolean(document.querySelector('dialog[open], .driver-popover'));

/**
 * Keyboard use of an open drawer: focus goes in when it opens, Tab stays inside (and in the messages next to it, for
 * their Undo), Esc closes it, and focus goes back to where it was. The page behind doesn't scroll meanwhile.
 */
export default function useDrawerFocus(ref: RefObject<HTMLElement | null>, open: boolean, onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const drawer = ref.current;
    if (!open || !drawer) return;
    const before = document.activeElement as HTMLElement | null;
    if (!covered()) drawer.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (covered()) return;
      if (e.key === 'Escape') return close.current();
      if (e.key !== 'Tab') return;
      const all = [drawer, ...document.querySelectorAll<HTMLElement>('.toasts')].flatMap((box) => [...box.querySelectorAll<HTMLElement>(FOCUSABLE)]);
      if (!all.length) return;
      e.preventDefault();
      const at = all.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (at <= 0 ? all.length - 1 : at - 1) : (at + 1) % all.length;
      all[next].focus();
    };
    document.addEventListener('keydown', onKey);

    const { style } = document.documentElement;
    const { overflow, paddingRight } = style;
    // As wide as the scrollbar that goes away, so the page doesn't jump.
    const bar = window.innerWidth - document.documentElement.clientWidth;
    style.overflow = 'hidden';
    if (bar > 0) style.paddingRight = `${bar}px`;

    return () => {
      document.removeEventListener('keydown', onKey);
      style.overflow = overflow;
      style.paddingRight = paddingRight;
      // Only when it is still in the drawer: a click elsewhere, or a new page, has put it somewhere already.
      const now = document.activeElement;
      if (before?.isConnected && (now === document.body || drawer.contains(now))) before.focus({ preventScroll: true });
    };
  }, [ref, open]);
}
