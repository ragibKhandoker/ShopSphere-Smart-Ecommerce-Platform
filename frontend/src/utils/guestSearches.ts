// The searches of a visitor who isn't signed in, kept in this browser, newest first. Signing in moves
// them into the account (hooks/useRecentSearches.ts).
//
// Remembering them is optional ("functional" storage, docs/COOKIE_CONSENT.md): without that consent nothing is
// read or written here, and utils/consent.ts removes the key when the consent is refused or withdrawn.
import { hasConsent } from './consent.ts';

const KEY = 'ss_recent_searches';

/** Same limits as the server (backend/src/validators/searchValidator.ts). */
export const MAX_RECENT = 8;
export const MIN_KEYWORD = 2;
const MAX_KEYWORD = 80;

export const cleanKeyword = (text: string) => text.trim().replace(/\s+/g, ' ').slice(0, MAX_KEYWORD).trim();

/** Two searches with the same key are the same search, whatever their capitals and spaces. */
export const searchKey = (keyword: string) => cleanKeyword(keyword.normalize('NFKC')).toLowerCase();

/** With a search at the top, and nowhere else. */
export const putFirst = <T extends { keyword: string }>(list: T[], item: T): T[] =>
  [item, ...list.filter((s) => searchKey(s.keyword) !== searchKey(item.keyword))].slice(0, MAX_RECENT);

const save = (keywords: string[]) => {
  if (!hasConsent('functional')) return;
  try {
    if (keywords.length) localStorage.setItem(KEY, JSON.stringify(keywords));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: searching still works, it just isn't remembered */
  }
};

export const guestSearches = {
  list(): string[] {
    if (!hasConsent('functional')) return [];
    try {
      const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
      return Array.isArray(value) ? value.filter((k): k is string => typeof k === 'string' && k.trim() !== '').slice(0, MAX_RECENT) : [];
    } catch {
      return []; // storage blocked, or not JSON
    }
  },
  add(keyword: string) {
    save(putFirst(this.list().map((k) => ({ keyword: k })), { keyword }).map((s) => s.keyword));
  },
  remove(keyword: string) {
    save(this.list().filter((k) => searchKey(k) !== searchKey(keyword)));
  },
  clear() {
    save([]);
  },
};
