import { AlertTriangle, Check, Copy, Home, RotateCcw } from 'lucide-react';
import { useState } from 'react';

interface Props {
  /** "page": a whole page or the app; "section": one part of a page (compact, inline). */
  variant?: 'page' | 'section';
  title?: string;
  message?: string;
  /**
   * The error report's id. Shown only when a report was made (monitoring on): a reference that leads nowhere
   * would only send the shopper and support looking for something that doesn't exist.
   */
  reference?: string;
  /** Tries again without reloading (the boundary is reset). */
  onRetry?: () => void;
  /** Shows "Go to the homepage". Off where the shopper is already there, or inside a small part of a page. */
  showHome?: boolean;
}

/** What a shopper sees when something broke: what happened, what to do, and a reference for support. */
export default function ErrorFallback({
  variant = 'page',
  title = 'Something went wrong',
  message = 'This part of the shop couldn’t be shown. Please try again. If it keeps happening, contact support.',
  reference,
  onRetry,
  showHome = variant === 'page',
}: Props) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (!reference) return;
    try {
      await navigator.clipboard.writeText(reference);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // No clipboard (an old browser, or not allowed): the reference stays on screen to copy by hand.
    }
  };

  const Heading = variant === 'page' ? 'h1' : 'h2';

  return (
    <section className={`error-fallback error-fallback--${variant}`} role="alert">
      <div className="error-fallback__card">
        <span className="error-fallback__icon" aria-hidden="true">
          <AlertTriangle size={variant === 'page' ? 28 : 20} />
        </span>
        <Heading className="error-fallback__title">{title}</Heading>
        <p className="error-fallback__text">{message}</p>

        {reference && (
          <div className="error-fallback__reference">
            <span>
              Reference: <code>{reference}</code>
            </span>
            <button type="button" className="error-fallback__copy" onClick={copy} aria-label="Copy the reference">
              {copied ? <Check size={15} /> : <Copy size={15} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        )}

        <div className="error-fallback__actions">
          {onRetry && (
            <button type="button" className="btn btn--primary" onClick={onRetry}>
              <RotateCcw size={16} /> Try again
            </button>
          )}
          {showHome && (
            // A full page load, not the router: after a crash the app's state may be what is broken.
            <a className="btn btn--ghost" href="/">
              <Home size={16} /> Go to the homepage
            </a>
          )}
        </div>
      </div>
    </section>
  );
}
