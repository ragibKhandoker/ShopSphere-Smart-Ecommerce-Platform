// Applies the saved day / night theme before the first paint (no flash). A file rather than an inline
// <script>, so the Content-Security-Policy (vercel.json) can refuse every inline script.
(function () {
  var theme;
  try {
    theme = localStorage.getItem('shopsphere-theme');
  } catch (e) {}
  if (theme !== 'dark' && theme !== 'light') {
    theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = theme;
})();
