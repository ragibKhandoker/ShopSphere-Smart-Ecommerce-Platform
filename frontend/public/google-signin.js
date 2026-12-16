// Draws Google's "Sign in with Google" button inside the frame page google-signin.html and hands the result
// to the shop page that shows the frame (src/components/auth/GoogleButton.tsx). Plain JavaScript, no build.
//
// Messages to the parent, always addressed to this site's own origin, so no other site can receive them
// (the page also refuses to be framed by other sites: frame-ancestors 'self', X-Frame-Options SAMEORIGIN):
//   { source: 'shopsphere-google', type: 'ready' | 'failed' | 'cancelled' }
//   { source: 'shopsphere-google', type: 'size', height }
//   { source: 'shopsphere-google', type: 'credential', credential }   the ID token for POST /api/auth/google
(() => {
  const params = new URLSearchParams(window.location.search);
  const clientId = params.get('client_id') || '';
  const dark = params.get('theme') === 'dark';
  const text = ['continue_with', 'signup_with', 'signin_with'].includes(params.get('text')) ? params.get('text') : 'continue_with';
  const width = Math.round(Math.min(400, Math.max(200, Number(params.get('width')) || 400)));

  const tell = (message) => window.parent.postMessage({ source: 'shopsphere-google', ...message }, window.location.origin);
  // Opened on its own instead of in the shop's frame: there is nobody to hand a sign-in to.
  if (window.parent === window) return;
  if (!clientId) return tell({ type: 'failed' });

  const slot = document.getElementById('button');
  new ResizeObserver(() => tell({ type: 'size', height: Math.ceil(document.body.getBoundingClientRect().height) })).observe(document.body);

  const script = document.createElement('script');
  // hl=en: the button's language (CSP matches the path, the query doesn't matter).
  script.src = 'https://accounts.google.com/gsi/client?hl=en';
  script.async = true;
  script.onerror = () => tell({ type: 'failed' });
  script.onload = () => {
    const gis = window.google && window.google.accounts && window.google.accounts.id;
    if (!gis) return tell({ type: 'failed' });
    gis.initialize({
      client_id: clientId,
      ux_mode: 'popup',
      callback: (res) => tell(res && res.credential ? { type: 'credential', credential: res.credential } : { type: 'cancelled' }),
    });
    gis.renderButton(slot, {
      type: 'standard',
      theme: dark ? 'filled_black' : 'outline',
      size: 'large',
      text,
      shape: 'pill',
      // The site is in English: don't let Google follow the browser's language.
      locale: 'en',
      logo_alignment: 'center',
      width,
    });
    tell({ type: 'ready' });
  };
  document.head.append(script);
})();
