import { Cookie } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { COOKIE_POLICY_PATH, PRIVACY_POLICY_PATH } from '../../config/consent.ts';
import { useConsent } from '../../context/ConsentContext.tsx';

// The first-visit cookie notice: a bar at the bottom that doesn't block the page. It stays until the visitor
// decides; nothing optional runs meanwhile (docs/COOKIE_CONSENT.md). Rejecting is as easy as accepting.
export default function CookieBanner() {
  const { bannerVisible, acceptAll, rejectOptional, openPreferences } = useConsent();
  // Kept on screen for its exit animation after a decision.
  const [rendered, setRendered] = useState(bannerVisible);
  useEffect(() => {
    if (bannerVisible) setRendered(true);
  }, [bannerVisible]);

  if (!rendered) return null;
  return (
    <section
      className={`cookie-banner ${bannerVisible ? '' : 'cookie-banner--leaving'}`}
      aria-labelledby="cookie-banner-title"
      aria-describedby="cookie-banner-text"
      onAnimationEnd={() => {
        if (!bannerVisible) setRendered(false);
      }}
    >
      <div className="cookie-banner__inner">
        <span className="cookie-banner__icon" aria-hidden="true">
          <Cookie size={24} />
        </span>
        <div className="cookie-banner__text">
          <h2 id="cookie-banner-title">We Value Your Privacy</h2>
          <p id="cookie-banner-text">
            We use necessary cookies to keep you signed in, hold your cart and secure checkout. With your permission
            we’d also remember your preferences and count visits anonymously to improve the shop. You can change
            your choice at any time from “Cookie Preferences” at the bottom of every page.{' '}
            <Link to={PRIVACY_POLICY_PATH}>Privacy Policy</Link> · <Link to={COOKIE_POLICY_PATH}>Cookie Policy</Link>
          </p>
        </div>
        <div className="cookie-banner__actions">
          <button type="button" className="btn btn--ghost cookie-banner__customize" onClick={openPreferences}>
            Customize Preferences
          </button>
          <button type="button" className="btn btn--outline" onClick={rejectOptional}>
            Reject Optional Cookies
          </button>
          <button type="button" className="btn btn--primary" onClick={acceptAll}>
            Accept All
          </button>
        </div>
      </div>
    </section>
  );
}
