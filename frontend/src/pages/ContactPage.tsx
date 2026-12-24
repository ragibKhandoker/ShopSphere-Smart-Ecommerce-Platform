import { Clock, LifeBuoy, Mail, MapPin, Phone } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { legalSeo } from '../../seo/pages.mjs';
import ContactForm from '../components/legal/ContactForm.tsx';
import LegalContent from '../components/legal/LegalContent.tsx';
import { RelatedPolicies } from '../components/legal/LegalStates.tsx';
import { site } from '../config/seo.ts';
import useBusinessInfo, { telOf } from '../hooks/useBusinessInfo.ts';
import useLegalPage from '../hooks/useLegalPage.ts';
import useSeo from '../hooks/useSeo.ts';
import { sectionsOf } from '../utils/legal.ts';

// /contact (docs/LEGAL_PAGES.md). The form always works; the text around it is there once an admin has published it, and
// contact details only once an admin has filled them in.
export default function ContactPage() {
  const { state } = useLegalPage('contact');
  const { confirmed: info } = useBusinessInfo();
  const page = state.status === 'ready' ? state.page : null;
  const sections = useMemo(() => (page ? sectionsOf(page.content) : []), [page]);
  // Until it is published the address keeps its fixed tags (seo/config.mjs).
  useSeo(page ? legalSeo(site, page) : null);

  return (
    <div className="legal-page">
      <header className="legal-hero">
        <span className="legal-hero__icon" aria-hidden="true">
          <Mail size={24} />
        </span>
        <h1>{page?.title ?? 'Contact us'}</h1>
        <p>{page?.description || 'Send us a message. We’ll give you a reference number, so you can ask about it again.'}</p>
      </header>
      <div className="contact-layout">
        <div className="contact-card">
          <ContactForm />
        </div>
        <aside className="contact-side" aria-label="Other ways to get help">
          {(info.contactEmail || info.contactPhone || info.contactAddress || info.supportHours) && (
            <section className="contact-card">
              <h2>Contact details</h2>
              <ul className="contact-details">
                {info.contactEmail && (
                  <li>
                    <Mail size={18} aria-hidden="true" />
                    <span>
                      Email
                      <a href={`mailto:${info.contactEmail}`}>{info.contactEmail}</a>
                    </span>
                  </li>
                )}
                {info.contactPhone && (
                  <li>
                    <Phone size={18} aria-hidden="true" />
                    <span>
                      Phone
                      <a href={telOf(info.contactPhone)}>{info.contactPhone}</a>
                    </span>
                  </li>
                )}
                {info.contactAddress && (
                  <li>
                    <MapPin size={18} aria-hidden="true" />
                    <span>
                      Address
                      <b>{info.contactAddress}</b>
                    </span>
                  </li>
                )}
                {info.supportHours && (
                  <li>
                    <Clock size={18} aria-hidden="true" />
                    <span>
                      Support hours
                      <b>{info.supportHours}</b>
                    </span>
                  </li>
                )}
              </ul>
            </section>
          )}
          {sections.length > 0 && (
            <div className="contact-card">
              <LegalContent sections={sections} className="legal-content--small" />
            </div>
          )}
          <section className="contact-card contact-help">
            <LifeBuoy size={22} aria-hidden="true" />
            <div>
              <h2>Need an answer now?</h2>
              <p>The Help Center explains orders, delivery, returns and your account.</p>
              <Link to="/help" className="btn btn--ghost btn--sm">
                Open the Help Center
              </Link>
            </div>
          </section>
        </aside>
      </div>
      <RelatedPolicies current="contact" />
    </div>
  );
}
