import { Link } from 'react-router-dom';
import { useConsent } from '../../context/ConsentContext.tsx';
import { footerColumns, paymentMethods, store } from '../../data/siteContent.js';
import Logo from '../common/Logo.jsx';
import SocialIcons from '../common/SocialIcons.jsx';
import InstallAppButton from '../pwa/InstallAppButton.tsx';

export default function Footer() {
  const { openPreferences } = useConsent();
  return (
    <footer className="footer">
      <div className="container footer__grid">
        <div className="footer__about">
          <Logo light />
          <p>
            Genuine electronics, fashion, beauty and home products, delivered across Bangladesh.
            Shopping online since 2021.
          </p>
          <ul className="footer__contact">
            <li>{store.address}</li>
            <li>
              <a href={`tel:${store.hotline.replace(/[^+\d]/g, '')}`}>{store.hotline}</a>
            </li>
            <li>
              <a href={`mailto:${store.email}`}>{store.email}</a>
            </li>
          </ul>
          <SocialIcons />
          <div className="footer__app">
            <InstallAppButton variant="footer" showInstalled />
          </div>
        </div>

        {footerColumns.map((col) => (
          <div key={col.title} className="footer__col">
            <h4>{col.title}</h4>
            <ul>
              {col.links.map((l) => (
                <li key={l.label}>
                  {l.action === 'cookie-preferences' ? (
                    <button type="button" className="footer-cookie-btn" onClick={openPreferences} aria-haspopup="dialog">
                      {l.label}
                    </button>
                  ) : (
                    <Link to={l.to}>{l.label}</Link>
                  )}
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
