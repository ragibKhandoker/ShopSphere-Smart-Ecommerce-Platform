import { Mail, MapPin, Phone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { footerColumns, paymentMethods, store } from '../../data/siteContent.js';
import Logo from '../common/Logo.jsx';
import SocialIcons from '../common/SocialIcons.jsx';

export default function Footer() {
  return (
    <footer className="footer">
      <div className="container footer__grid">
        <div className="footer__about">
          <Logo light />
          <p>
            Bangladesh’s destination for genuine products — electronics, fashion, beauty and home
            essentials, delivered fast to your door.
          </p>
          <ul className="footer__contact">
            <li>
              <MapPin size={16} /> {store.address}
            </li>
            <li>
              <Phone size={16} /> {store.hotline}
            </li>
            <li>
              <Mail size={16} /> {store.email}
            </li>
          </ul>
          <SocialIcons />
        </div>

        {footerColumns.map((col) => (
          <div key={col.title} className="footer__col">
            <h4>{col.title}</h4>
            <ul>
              {col.links.map((l) => (
                <li key={l.label}>
                  <Link to={l.to}>{l.label}</Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="footer__bottom">
        <div className="container footer__bottom-inner">
          <p>© {new Date().getFullYear()} {store.name}. All rights reserved.</p>
          <div className="footer__payments" aria-label="Accepted payment methods">
            {paymentMethods.map((m) => (
              <span key={m} className="pay-badge">
                {m}
              </span>
            ))}
          </div>
        </div>
      </div>
    </footer>
  );
}
