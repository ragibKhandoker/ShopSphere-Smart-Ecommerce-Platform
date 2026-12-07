import { useEffect, useState } from 'react';

interface PreloaderProps {
  /** Line shown under the logo, e.g. "Preparing your sign-up…". */
  message?: string;
}

/** Full-screen loading screen: the brand mark with a spinning ring and bouncing dots. */
export default function Preloader({ message = 'Loading…' }: PreloaderProps) {
  return (
    <div className="preloader" role="status" aria-live="polite">
      <div className="preloader__mark" aria-hidden="true">
        <span className="preloader__ring" />
        <span className="preloader__letter">S</span>
      </div>
      <p className="preloader__brand" aria-hidden="true">
        Shop<span>Sphere</span>
      </p>
      <p className="preloader__message">{message}</p>
      <div className="preloader__dots" aria-hidden="true">
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

/**
 * True once the preloader has been shown for at least `minMs` and `image` (if given) has
 * loaded, or after `maxMs` at the latest, so a slow photo never keeps the user waiting.
 */
export function usePreloader(minMs = 1100, image?: string, maxMs = 2500): boolean {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const min = reducedMotion() ? 250 : minMs;
    let timeUp = false;
    let imageDone = !image;
    const finish = () => {
      if (timeUp && imageDone) setReady(true);
    };

    const minTimer = setTimeout(() => {
      timeUp = true;
      finish();
    }, min);
    const maxTimer = setTimeout(() => setReady(true), Math.max(maxMs, min));

    let img: HTMLImageElement | undefined;
    if (image) {
      img = new Image();
      img.onload = img.onerror = () => {
        imageDone = true;
        finish();
      };
      img.src = image;
    }

    return () => {
      clearTimeout(minTimer);
      clearTimeout(maxTimer);
      if (img) img.onload = img.onerror = null;
    };
  }, [minMs, image, maxMs]);

  return ready;
}
