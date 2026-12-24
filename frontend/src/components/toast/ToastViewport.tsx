import { useEffect, useRef, useSyncExternalStore } from 'react';
import { toastStore } from '../../utils/toast.ts';
import ToastCard from './ToastCard.tsx';

const openDialog = () => [...document.querySelectorAll('dialog[open]')].at(-1) ?? null;

/** Where toasts show (Layout). Only this is drawn again when one comes or goes, never the pages. */
export default function ToastViewport() {
  const items = useSyncExternalStore(toastStore.subscribe, toastStore.get);
  const box = useRef<HTMLElement>(null);
  const above = useRef<Element | null>(null);

  // In the browser's top layer, so a toast also shows over an open <dialog>. The layer is in order of opening: a
  // dialog that opened later is on top until this is opened again. Without popovers it is a fixed box.
  useEffect(() => {
    const el = box.current;
    if (!el?.showPopover || !items.length) return;
    const dialog = openDialog();
    const isOpen = el.matches(':popover-open');
    if (isOpen && (!dialog || dialog === above.current)) return;
    if (isOpen) el.hidePopover();
    el.showPopover();
    above.current = dialog;
  }, [items]);

  // Nothing disappears unseen while another tab is open.
  useEffect(() => {
    const onVisibility = () => (document.hidden ? toastStore.hold() : toastStore.release());
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      toastStore.release();
    };
  }, []);

  // The toast under the pointer, or with the focus, is gone: no "pointer left" or blur comes for it.
  useEffect(() => {
    const el = box.current;
    if (!document.hidden && !el?.contains(document.activeElement) && !el?.matches(':hover')) toastStore.release();
  }, [items]);

  return (
    <section
      ref={box}
      popover="manual"
      className="toasts"
      aria-label="Messages"
      onPointerEnter={(e) => e.pointerType === 'mouse' && toastStore.hold()}
      onPointerLeave={toastStore.release}
      onFocus={toastStore.hold}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && toastStore.release()}
    >
      {items.map((item) => (
        <ToastCard key={item.id} item={item} />
      ))}
    </section>
  );
}
