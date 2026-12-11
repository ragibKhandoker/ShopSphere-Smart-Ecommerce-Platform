import { Link } from 'react-router-dom';
import { sized } from '../../utils/image.js';
import Logo from '../common/Logo.jsx';
import ThemeToggle from '../common/ThemeToggle.jsx';

const PERKS = [
  'Free delivery on orders over ৳999',
  'Pay with bKash, Nagad, card or cash',
  'Genuine products from official brands',
];

// The sign-up card's soft spotlight follows the pointer: store its position as CSS variables.
const trackPointer = (e) => {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
  e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
};

// Split layout for the login / register pages: real-photo brand panel + form card.
// `variant="signup"`: the register look (aurora page, glass card, pointer spotlight).
// `asideExtra`: shown on the photo panel in place of the perks list.
// `asideDecor`: free-floating pieces drawn over the photo (e.g. notification cards).
/**
 * @param {{
 *   image: string;
 *   eyebrow: import('react').ReactNode;
 *   heading: import('react').ReactNode;
 *   text: import('react').ReactNode;
 *   variant?: 'default' | 'signup';
 *   asideExtra?: import('react').ReactNode;
 *   asideDecor?: import('react').ReactNode;
 *   children: import('react').ReactNode;
 * }} props
 */
export default function AuthLayout({ image, eyebrow, heading, text, variant = 'default', asideExtra, asideDecor, children }) {
  const signup = variant === 'signup';
  return (
    <div className={`container auth ${signup ? 'auth--signup' : ''}`}>
      <div className="auth__card">
        <aside className="auth__aside">
          {/* The photo panel is hidden on small phones, so pick a modest size. */}
          <img src={sized(image, 720)} alt="" className="auth__image" decoding="async" />
          {asideDecor}
          <div className="auth__aside-content">
            <span className="auth__eyebrow">{eyebrow}</span>
            <h2>{heading}</h2>
            <p>{text}</p>
            {asideExtra ?? (
              <ul className="auth__perks">
                {PERKS.map((perk) => (
                  <li key={perk}>{perk}</li>
                ))}
              </ul>
            )}
          </div>
        </aside>
        <section className="auth__main" onPointerMove={signup ? trackPointer : undefined}>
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
