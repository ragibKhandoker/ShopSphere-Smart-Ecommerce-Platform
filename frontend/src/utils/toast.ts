// Short messages in the corner of the screen (docs/UX_HELPERS.md). A plain module, so anything can use it: components,
// hooks, contexts and code outside React. components/toast/ToastViewport.tsx draws what is in here.
//
//   toast.success('Address saved');
//   toast.error(readApiError(err).message, { title: 'Couldn’t save it' });
//   const id = toast.loading('Uploading…');  toast.success('Uploaded', { id });   // the same toast changes
//   await toast.promise(work, { loading: 'Working…', success: 'Done', error: (err) => readApiError(err).message });

export type ToastType = 'success' | 'error' | 'warning' | 'info' | 'loading';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  /** A toast with the same id is changed instead of adding another one. */
  id?: string;
  title?: string;
  /** How long it stays, in ms; Infinity: until it is closed. Default: by type, longer for longer texts. */
  duration?: number;
  /** One button. The toast closes when it is pressed. */
  action?: ToastAction;
  /** The page already says this out loud (a form's own alert): not announced a second time by screen readers. */
  quiet?: boolean;
}

export interface ToastItem {
  id: string;
  type: ToastType;
  message: string;
  title?: string;
  action?: ToastAction;
  quiet: boolean;
  duration: number;
  /** Goes up when the toast is changed or said again: its bar starts over. */
  revision: number;
  leaving: boolean;
}

/** More than this at once pushes the oldest out. */
export const MAX_TOASTS = 4;
/** Matches the exit animation in styles/toast.css. */
const LEAVE_MS = 200;
const MAX_DURATION = 12_000;
const DURATIONS: Record<ToastType, number> = { success: 3500, info: 4500, warning: 6000, error: 7000, loading: Infinity };

const defaultDuration = (type: ToastType, text: string, hasAction: boolean) => {
  const base = DURATIONS[type];
  if (base === Infinity) return base;
  // About 15 characters a second is a comfortable reading speed.
  return Math.min(MAX_DURATION, Math.max(base + (hasAction ? 1500 : 0), 1500 + text.length * 65));
};

let items: readonly ToastItem[] = [];
let held = false;
let counter = 0;
const listeners = new Set<() => void>();
const timers = new Map<string, { handle?: ReturnType<typeof setTimeout>; left: number; startedAt: number }>();

const publish = (next: readonly ToastItem[]) => {
  items = next;
  for (const listener of listeners) listener();
};

const stopTimer = (id: string) => {
  clearTimeout(timers.get(id)?.handle);
  timers.delete(id);
};

const run = (id: string) => {
  const timer = timers.get(id);
  if (!timer || held) return;
  clearTimeout(timer.handle);
  timer.startedAt = Date.now();
  timer.handle = setTimeout(() => dismiss(id), timer.left);
};

const startTimer = (id: string, duration: number) => {
  stopTimer(id);
  if (!Number.isFinite(duration)) return;
  timers.set(id, { left: duration, startedAt: Date.now() });
  run(id);
};

/** Closes one toast, or all of them. An id that is gone already is fine. */
const dismiss = (id?: string) => {
  const going = items.filter((t) => !t.leaving && (id === undefined || t.id === id)).map((t) => t.id);
  if (!going.length) return;
  going.forEach(stopTimer);
  publish(items.map((t) => (going.includes(t.id) ? { ...t, leaving: true } : t)));
  setTimeout(() => {
    // Shown again while it was leaving: it stays.
    const next = items.filter((t) => !(going.includes(t.id) && t.leaving));
    if (next.length !== items.length) publish(next);
  }, LEAVE_MS);
};

const show = (type: ToastType, message: string, options: ToastOptions = {}): string => {
  const { title, action, quiet = false } = options;
  const same = items.find((t) => (options.id ? t.id === options.id : !t.leaving && t.type === type && t.message === message && t.title === title));
  const id = same?.id ?? options.id ?? `toast-${++counter}`;
  const duration = options.duration ?? defaultDuration(type, `${title ?? ''} ${message}`, Boolean(action));
  const item: ToastItem = { id, type, message, title, action, quiet, duration, revision: (same?.revision ?? 0) + 1, leaving: false };

  publish(same ? items.map((t) => (t.id === id ? item : t)) : [...items, item]);
  startTimer(id, duration);

  // Too many: the oldest goes first, but work that is still running keeps its toast.
  const staying = items.filter((t) => !t.leaving);
  if (staying.length > MAX_TOASTS) dismiss((staying.find((t) => t.type !== 'loading' && t.id !== id) ?? staying[0]).id);
  return id;
};

type Text<T> = string | ((value: T) => string);
export interface PromiseMessages<T> extends Omit<ToastOptions, 'duration'> {
  loading: string;
  success: Text<T>;
  error: Text<unknown>;
  successTitle?: string;
  errorTitle?: string;
}
const textOf = <T,>(text: Text<T>, value: T) => (typeof text === 'function' ? text(value) : text);

/** A toast that follows some work. Returns the same promise, so its result and its failure are still the caller's. */
const promise = <T,>(work: Promise<T> | (() => Promise<T>), { loading, success, error, successTitle, errorTitle, ...options }: PromiseMessages<T>): Promise<T> => {
  const id = show('loading', loading, options);
  const running = typeof work === 'function' ? work() : work;
  running.then(
    (value) => show('success', textOf(success, value), { ...options, id, title: successTitle }),
    (err: unknown) => show('error', textOf(error, err), { ...options, id, title: errorTitle }),
  );
  return running;
};

const typed = (type: ToastType) => (message: string, options?: ToastOptions) => show(type, message, options);

export const toast = {
  success: typed('success'),
  error: typed('error'),
  warning: typed('warning'),
  info: typed('info'),
  /** Stays until it is changed (the same id) or dismissed. */
  loading: typed('loading'),
  show,
  dismiss,
  promise,
};

// ---------- For the viewport ----------

export const toastStore = {
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  get: () => items,
  /** Someone is reading (pointer or focus on a toast, or another tab): nothing disappears meanwhile. */
  hold: () => {
    if (held) return;
    held = true;
    for (const timer of timers.values()) {
      clearTimeout(timer.handle);
      timer.left = Math.max(1000, timer.left - (Date.now() - timer.startedAt));
    }
  },
  release: () => {
    if (!held) return;
    held = false;
    for (const id of timers.keys()) run(id);
  },
};
