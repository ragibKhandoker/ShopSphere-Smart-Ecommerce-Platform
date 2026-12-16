// Applies the saved day / night theme before the first paint (no flash). A file rather than an inline
// <script>, so the Content-Security-Policy (vercel.json) can refuse every inline script.
// The saved theme is read only when the visitor allowed functional storage (ss_consent cookie, see
// src/utils/consent.ts, which also checks the policy version and expiry once the app loads).
(function () {
  var theme;
  var functional = false;
  try {
    var m = document.cookie.match(/(?:^|; )ss_consent=([^;]*)/);
    functional = !!m && JSON.parse(decodeURIComponent(m[1])).functional === true;
  } catch (e) {}
  try {
    if (functional) theme = localStorage.getItem('shopsphere-theme');
  } catch (e) {}
  if (theme !== 'dark' && theme !== 'light') {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = theme;
})();
