import { useEffect, useRef, useState } from 'react';
import { useTheme } from '../../context/ThemeContext.jsx';

// "Continue with Google" button, drawn by Google Identity Services (GIS).
// GIS hands back an ID token ("credential"), which the backend verifies at POST /api/auth/google.

const CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
const GIS_SRC = 'https://accounts.google.com/gsi/client';

type GoogleIdApi = {
  initialize: (config: {
    client_id: string;
    callback: (res: { credential?: string }) => void;
    ux_mode?: 'popup' | 'redirect';
    cancel_on_tap_outside?: boolean;
  }) => void;
  renderButton: (parent: HTMLElement, options: Record<string, string | number>) => void;
};

declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdApi } };
  }
}

// The GIS script is loaded once, the first time a Google button is shown.
let gisPromise: Promise<GoogleIdApi> | undefined;
const loadGis = () =>
  (gisPromise ??= new Promise<GoogleIdApi>((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve(window.google.accounts.id);
    const script = document.createElement('script');
    script.src = GIS_SRC;
    script.async = true;
    script.onload = () =>
      window.google?.accounts?.id ? resolve(window.google.accounts.id) : reject(new Error('GIS unavailable'));
    script.onerror = () => {
      gisPromise = undefined; // allow a retry on the next mount
      reject(new Error('GIS failed to load'));
    };
    document.head.appendChild(script);
  }));

type Props = {
  onCredential: (credential: string) => void;
  onError: (message: string) => void;
  disabled?: boolean;
  text?: 'continue_with' | 'signup_with' | 'signin_with';
};

const GoogleLogo = () => (
  <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
);

export default function GoogleButton({ onCredential, onError, disabled = false, text = 'continue_with' }: Props) {
  const { isDark } = useTheme() as unknown as { isDark: boolean };
  const wrapRef = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState(false);

  // Latest callbacks, so GIS (initialised once per render pass) always calls the current ones.
  const handlers = useRef({ onCredential, onError });
  handlers.current = { onCredential, onError };

  // GIS draws a fixed-width button: match the form's width (GIS allows 200–400px).
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(Math.min(400, Math.max(200, el.clientWidth))));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!CLIENT_ID || !width) return;
    let cancelled = false;
    loadGis()
      .then((gis) => {
        if (cancelled || !slotRef.current) return;
        gis.initialize({
          client_id: CLIENT_ID,
          ux_mode: 'popup',
          callback: (res) => {
            if (res.credential) handlers.current.onCredential(res.credential);
            else handlers.current.onError('Google sign-in was cancelled. Please try again.');
          },
        });
        slotRef.current.innerHTML = '';
        gis.renderButton(slotRef.current, {
          type: 'standard',
          theme: isDark ? 'filled_black' : 'outline',
          size: 'large',
          text,
          shape: 'pill',
          // The site is in English: don't let GIS follow the browser's language.
          locale: 'en',
          logo_alignment: 'center',
          width,
        });
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [width, isDark, text]);

  // Not configured, or Google's script couldn't load (offline, blocked): show a look-alike
  // button that explains why instead of an empty gap.
  const fallback = !CLIENT_ID || failed;

  return (
    <div ref={wrapRef} className={`google-btn ${disabled ? 'google-btn--busy' : ''}`} aria-busy={disabled}>
      {fallback ? (
        <button
          type="button"
          className="google-btn__fallback"
          disabled={disabled}
          onClick={() =>
            onError(
              CLIENT_ID
                ? 'Couldn’t reach Google. Check your connection or ad-blocker, then reload the page.'
                : 'Google sign-in isn’t set up yet. Please sign up with your email for now.',
            )
          }
        >
          <GoogleLogo /> Continue with Google
        </button>
      ) : (
        <div ref={slotRef} className="google-btn__slot" />
      )}
    </div>
  );
}
