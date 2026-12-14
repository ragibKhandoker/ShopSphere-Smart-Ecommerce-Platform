// What was typed in at checkout: kept for this tab, so that reloading the page or going back for another
// product doesn't lose it. It names its customer, for when someone else signs in.

/** As many characters as the backend accepts (models/Order.ts). */
export const MAX_NOTE_LENGTH = 500;
const MAX_CODE_LENGTH = 40;

const kept = (key: string, max: number) => ({
  read(userId: string): string {
    try {
      const saved = JSON.parse(sessionStorage.getItem(key) ?? 'null') as { user?: unknown; text?: unknown } | null;
      return saved?.user === userId && typeof saved.text === 'string' ? saved.text.slice(0, max) : '';
    } catch {
      return '';
    }
  },
  save(userId: string, text: string) {
    try {
      if (text) sessionStorage.setItem(key, JSON.stringify({ user: userId, text }));
      else sessionStorage.removeItem(key);
    } catch {
      /* storage blocked: it is then only kept while the page is open */
    }
  },
});

/** The note to the seller while it is being written. */
export const orderNote = kept('ss_order_note', MAX_NOTE_LENGTH);

/** The code that is applied. Only the code: what it takes off is asked from the server again. */
export const checkoutCode = kept('ss_checkout_code', MAX_CODE_LENGTH);
