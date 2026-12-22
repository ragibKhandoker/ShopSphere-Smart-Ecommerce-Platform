// The offline page's Retry button (offline.html): loads the page again once the shop answers. A file, because the
// Content-Security-Policy allows no inline script.
(() => {
  const button = document.getElementById('off-retry');
  const status = document.getElementById('off-status');
  const retry = async () => {
    button.disabled = true;
    status.textContent = 'Checking your connection…';
    try {
      // The page itself, past every cache: answers only when the site can be reached.
      const res = await fetch(location.href, { cache: 'no-store' });
      if (res.ok) return location.reload();
      throw new Error(String(res.status));
    } catch {
      status.textContent = navigator.onLine ? 'ShopSphere can’t be reached yet. Please try again in a moment.' : 'Still offline. Check your Wi-Fi or mobile data.';
      button.disabled = false;
    }
  };
  button.addEventListener('click', retry);
  // Back online: try by itself.
  window.addEventListener('online', retry);
})();
