import { useEffect, useRef, useState } from 'react';
import { useTheme } from '../../context/ThemeContext.jsx';

// "Continue with Google" button, drawn by Google Identity Services (GIS).
// GIS hands back an ID token ("credential"), which the backend verifies at POST /api/v1/auth/google.
//
// GIS styles its button with inline styles, which the shop's strict Content-Security-Policy refuses. So the
// button lives on its own small page, public/google-signin.html (with public/google-signin.js), shown here in a
// same-origin frame: that page alone has a policy that allows them (docs/SECURITY_HEADERS.md), and the shop's
// pages never load Google's script. The frame posts the credential back; only messages from this site's own
// origin and from this frame are accepted.

const CLIENT_ID: string = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
const FRAME = '/google-signin.html';
const SOURCE = 'shopsphere-google';

type FrameMessage =
  | { source: typeof SOURCE; type: 'ready' | 'failed' | 'cancelled' }
  | { source: typeof SOURCE; type: 'size'; height: number }
  | { source: typeof SOURCE; type: 'credential'; credential: string };

const isFrameMessage = (data: unknown): data is FrameMessage =>
  typeof data === 'object' && data !== null && (data as { source?: unknown }).source === SOURCE;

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
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(48);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  // Latest callbacks, so the message listener always calls the current ones.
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
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== frameRef.current?.contentWindow) return;
      const data: unknown = event.data;
      if (!isFrameMessage(data)) return;
      if (data.type === 'ready') setReady(true);
      else if (data.type === 'failed') setFailed(true);
      else if (data.type === 'size' && Number.isFinite(data.height)) setHeight(Math.min(120, Math.max(40, data.height)));
      else if (data.type === 'credential' && typeof data.credential === 'string') handlers.current.onCredential(data.credential);
      else if (data.type === 'cancelled') handlers.current.onError('Google sign-in was cancelled. Please try again.');
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // A new frame (other theme or width) starts again from "loading".
  const src = width
    ? `${FRAME}?${new URLSearchParams({ client_id: CLIENT_ID, theme: isDark ? 'dark' : 'light', text, width: String(width) })}`
    : '';
  useEffect(() => setReady(false), [src]);

  // Google's script not answering at all (blocked, offline) counts as failed.
  useEffect(() => {
    if (!src || ready || failed) return;
    const timer = window.setTimeout(() => setFailed(true), 15_000);
    return () => window.clearTimeout(timer);
  }, [src, ready, failed]);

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
        <div className={`google-btn__slot ${ready ? 'is-ready' : ''}`}>
          {!ready && <span className="google-btn__placeholder skeleton" aria-hidden="true" />}
          {src && (
            <iframe
              ref={frameRef}
              src={src}
              title="Sign in with Google"
              className="google-btn__frame"
              height={height}
              tabIndex={disabled ? -1 : undefined}
            />
          )}
        </div>
      )}
    </div>
  );
}
