import { ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { COOKIE_POLICY_PATH } from '../config/consent.ts';
import { useConsent } from '../context/ConsentContext.tsx';
import { store } from '../data/siteContent.js';
import useBusinessInfo from '../hooks/useBusinessInfo.ts';

// Shown at /privacy-policy until an admin publishes the full policy (docs/LEGAL_PAGES.md).
//
// A short, factual privacy notice: what the shop keeps and why. Cookies are explained in full on the
// Cookie Policy page.
export default function PrivacyPolicyPage() {
  const { openPreferences } = useConsent();
  const { email, hotline, address } = useBusinessInfo();

  return (
    <article className="policy-page">
      <header className="policy-page__hero">
        <h1>
          <ShieldCheck size={28} aria-hidden="true" style={{ verticalAlign: '-4px', marginRight: 10, color: 'var(--primary)' }} />
          Privacy Policy
        </h1>
        <p>What {store.name} keeps about you, why, and the choices you have.</p>
      </header>

      <section>
        <h2>What we keep</h2>
        <ul>
          <li><strong>Your account:</strong> name, email address, phone number, profile photo and delivery addresses.</li>
          <li><strong>Your orders:</strong> what you bought, delivery details, payment method and order history.</li>
          <li><strong>What you write:</strong> reviews, messages with sellers, and order notes.</li>
          <li>
            <strong>Sign-in security:</strong> the devices and browsers you sign in from, with the time, IP address and
            approximate location, so we can alert you to sign-ins you don’t recognise and let you sign other devices out.
          </li>
          <li><strong>Your activity:</strong> wishlist, followed stores and, when signed in, recent searches.</li>
          <li>
            <strong>Back-in-stock requests:</strong> the email address you give us and the product, also without an account. We
            send one email, and delete the request 180 days after it was sent or cancelled.
          </li>
        </ul>
      </section>

      <section>
        <h2>Why we use it</h2>
        <ul>
          <li>To run your account, deliver your orders and handle cancellations.</li>
          <li>To send emails about your account and orders (verification codes, order updates, security alerts).</li>
          <li>To keep the shop secure and prevent abuse.</li>
          <li>With your permission only: to remember preferences and count visits anonymously (see the Cookie Policy).</li>
        </ul>
        <p>We don’t sell your data and don’t use it for third-party advertising.</p>
      </section>

      <section>
        <h2>Who else receives it</h2>
        <ul>
          <li>Sellers receive what they need to fulfil your order, such as your name, phone number and delivery address.</li>
          <li>Our hosting, email and image-storage providers process data for us, only to run the shop.</li>
          <li>If you use “Continue with Google”, Google confirms your identity to us.</li>
        </ul>
      </section>

      <section>
        <h2>Cookies</h2>
        <p>
          The <Link to={COOKIE_POLICY_PATH}>Cookie Policy</Link> lists every cookie and storage key we use. You can change
          your choice at any time:{' '}
          <button type="button" className="btn btn--ghost btn--sm" onClick={openPreferences} aria-haspopup="dialog">
            Cookie Preferences
          </button>
        </p>
      </section>

      <section>
        <h2>Your choices</h2>
        <ul>
          <li>Update your profile and addresses, and sign out other devices, from your account.</li>
          <li>Ask us for a copy of your data, or to delete your account, using the contact details below.</li>
        </ul>
      </section>

      <section>
        <h2>Contact</h2>
        <p>
          Email <a href={`mailto:${email}`}>{email}</a>, call {hotline}, use the <Link to="/contact">contact form</Link>, or write to {address}.
        </p>
      </section>
    </article>
  );
}
