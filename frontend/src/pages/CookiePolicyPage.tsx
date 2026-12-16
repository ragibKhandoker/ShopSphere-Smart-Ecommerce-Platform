import { Cookie, SlidersHorizontal } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { CONSENT_MAX_AGE_DAYS, CONSENT_VERSION, PRIVACY_POLICY_PATH } from '../config/consent.ts';
import { useConsent } from '../context/ConsentContext.tsx';
import { COOKIE_CATEGORIES } from '../data/cookieCatalog.ts';
import { store } from '../data/siteContent.js';
import { formatDateTime } from '../utils/orderStatus.ts';

// The Cookie Policy: every cookie and storage key the shop really uses (data/cookieCatalog.ts), the visitor's
// current choice, and how to change or withdraw it (docs/COOKIE_CONSENT.md).
export default function CookiePolicyPage() {
  const { consent, choices, openPreferences } = useConsent();

  useEffect(() => {
    document.title = 'Cookie Policy | ShopSphere';
  }, []);

  return (
    <article className="policy-page">
      <header className="policy-page__hero">
        <h1>
          <Cookie size={28} aria-hidden="true" style={{ verticalAlign: '-4px', marginRight: 10, color: 'var(--accent)' }} />
          Cookie Policy
        </h1>
        <p>
          What ShopSphere stores in your browser, why, for how long, and how you control it. We only list what the shop
          really uses.
        </p>
        <div className="policy-page__meta">
          <span>Policy version: {CONSENT_VERSION}</span>
          <span>{consent ? `Your choice saved: ${formatDateTime(consent.consentTimestamp)}` : 'You haven’t made a choice yet'}</span>
        </div>
        <button type="button" className="btn btn--primary" onClick={openPreferences} aria-haspopup="dialog">
          <SlidersHorizontal size={17} /> Manage cookie preferences
        </button>
      </header>

      <section>
        <h2>What cookies and browser storage are</h2>
        <p>
          Cookies are small text files a website saves in your browser. Local storage and session storage are similar
          places in the browser where a site can keep data: local storage until it is removed, session storage until you
          close the tab. This policy covers all three.
        </p>
      </section>

      <section>
        <h2>The categories, and what we use in each</h2>
        <p>
          Strictly necessary items are always on, because the shop can’t work without them. Everything else is off until
          you turn it on, and nothing in an optional category is read or written before that.
        </p>
        {COOKIE_CATEGORIES.map((category) => {
          const on = category.id === 'necessary' || choices[category.id];
          return (
            <div key={category.id}>
              <h3>
                {category.title}
                <span className={`policy-page__status ${on ? 'policy-page__status--on' : 'policy-page__status--off'}`}>
                  {category.id === 'necessary' ? 'Always active' : on ? 'On for you' : 'Off for you'}
                </span>
              </h3>
              <p>{category.summary}</p>
              {category.id !== 'necessary' && <p><strong>If you turn it off:</strong> {category.whenOff}</p>}
              {category.items.length ? (
                <div className="policy-table-wrap">
                  <table className="policy-table">
                    <thead>
                      <tr>
                        <th scope="col">Name</th>
                        <th scope="col">Type</th>
                        <th scope="col">Purpose</th>
                        <th scope="col">Duration</th>
                        <th scope="col">Set by</th>
                      </tr>
                    </thead>
                    <tbody>
                      {category.items.map((item) => (
                        <tr key={item.name}>
                          <td><code>{item.name}</code></td>
                          <td>{item.kind}</td>
                          <td>{item.purpose}</td>
                          <td>{item.duration}</td>
                          <td>{item.party}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="policy-empty">ShopSphere sets no cookies in this category today.</p>
              )}
            </div>
          );
        })}
      </section>

      <section>
        <h2>Other services the pages load</h2>
        <ul>
          <li>
            <strong>Google Fonts</strong> (fonts.googleapis.com, fonts.gstatic.com) provides the Ubuntu typeface. Your
            browser downloads the font from Google, which receives your IP address as with any download; Google Fonts sets
            no cookies.
          </li>
          <li>
            <strong>Product images</strong> are served from Cloudinary and Unsplash. Your browser downloads them like any
            picture; we don’t use these services to track you.
          </li>
          <li>
            <strong>Google Sign-In</strong> loads only on the sign-in and sign-up pages, for “Continue with Google”. It is
            part of signing in, so it is listed under strictly necessary.
          </li>
        </ul>
        <p>We use no third-party analytics, advertising or social-media tracking scripts.</p>
      </section>

      <section>
        <h2>Changing or withdrawing your consent</h2>
        <ul>
          <li>
            Choose <strong>Cookie Preferences</strong> at the bottom of any page, or the button above, to turn a category
            on or off at any time. Your change applies at once.
          </li>
          <li>
            When you turn <strong>Functional</strong> off, your saved theme and recent searches are deleted from this
            browser. When you turn <strong>Analytics</strong> off, counting stops and the <code>ss_guest</code> cookie is
            deleted.
          </li>
          <li>
            Your choice lasts {CONSENT_MAX_AGE_DAYS} days. We ask again after that, and whenever this policy changes in a
            way that needs your agreement.
          </li>
          <li>
            You can also delete cookies and site data in your browser’s settings. The shop will then ask for your choice
            again.
          </li>
        </ul>
      </section>

      <section>
        <h2>The record of your choice</h2>
        <p>
          So we can show that consent was given, each choice is also saved on our server with a random id made by your
          browser, the four choices, the policy version and the time. It contains no name, email, IP address or device
          details, and is deleted a year after your last change.
        </p>
      </section>

      <section>
        <h2>Contact</h2>
        <p>
          Questions about cookies or your data? Email <a href={`mailto:${store.email}`}>{store.email}</a> or call{' '}
          {store.hotline}. See also our <Link to={PRIVACY_POLICY_PATH}>Privacy Policy</Link>.
        </p>
      </section>
    </article>
  );
}
