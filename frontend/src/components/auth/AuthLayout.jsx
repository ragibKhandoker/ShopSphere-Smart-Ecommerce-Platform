import { Link } from 'react-router-dom';
import { sized } from '../../utils/image.js';
import Logo from '../common/Logo.jsx';
import ThemeToggle from '../common/ThemeToggle.jsx';

const PERKS = [
  'Free delivery on orders over ৳999',
  'Pay with bKash, Nagad, card or cash',
  'Genuine products from official brands',
];

// Split layout for the login / register pages: real-photo brand panel + form card.
// `compact`: tighter spacing so a longer form (register) fits on one screen.
export default function AuthLayout({ image, eyebrow, heading, text, compact = false, children }) {
  return (
    <div className={`container auth ${compact ? 'auth--compact' : ''}`}>
      <div className="auth__card">
        <aside className="auth__aside">
          {/* The photo panel is hidden on small phones, so pick a modest size. */}
          <img src={sized(image, 720)} alt="" className="auth__image" decoding="async" />
          <div className="auth__aside-content">
            <span className="auth__eyebrow">{eyebrow}</span>
            <h2>{heading}</h2>
            <p>{text}</p>
            <ul className="auth__perks">
              {PERKS.map((perk) => (
                <li key={perk}>{perk}</li>
              ))}
            </ul>
          </div>
        </aside>
        <section className="auth__main">
          <div className="auth__topbar">
            <Logo />
            <div className="auth__topbar-actions">
              <ThemeToggle />
              <Link to="/" className="auth__back">
                Back to shop
              </Link>
            </div>
          </div>
          {children}
        </section>
      </div>
    </div>
  );
}
