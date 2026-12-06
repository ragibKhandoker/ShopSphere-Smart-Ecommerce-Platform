// Where the JWT lives in the browser.
// "Remember me" keeps it in localStorage (survives restarts); otherwise sessionStorage
// (cleared when the browser closes). Storage access is wrapped because it can be blocked.
const KEY = 'ss_token';

const safe = (fn, fallback = null) => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

export const tokenStorage = {
  get: () => safe(() => sessionStorage.getItem(KEY) || localStorage.getItem(KEY)),
  set: (token, remember) =>
    safe(() => {
      (remember ? sessionStorage : localStorage).removeItem(KEY);
      (remember ? localStorage : sessionStorage).setItem(KEY, token);
    }),
  clear: () =>
    safe(() => {
      localStorage.removeItem(KEY);
      sessionStorage.removeItem(KEY);
    }),
};
