// The note to the seller while it is being written: kept for this tab, so that reloading the checkout or
// going back for another product doesn't lose it. It names its customer, for when someone else signs in.
const KEY = 'ss_order_note';

/** As many characters as the backend accepts (models/Order.ts). */
export const MAX_NOTE_LENGTH = 500;

export const orderNote = {
  read(userId: string): string {
    try {
      const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { user?: unknown; text?: unknown } | null;
      return saved?.user === userId && typeof saved.text === 'string' ? saved.text.slice(0, MAX_NOTE_LENGTH) : '';
    } catch {
      return '';
    }
  },
  save(userId: string, text: string) {
    try {
      if (text) sessionStorage.setItem(KEY, JSON.stringify({ user: userId, text }));
      else sessionStorage.removeItem(KEY);
    } catch {
      /* storage blocked: the note is then only kept while the page is open */
    }
  },
};
