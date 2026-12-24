import { MessageCircle, ShoppingBag, Store } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { legalSeo, unpublishedSeo } from '../../seo/pages.mjs';
import LegalContent from '../components/legal/LegalContent.tsx';
import { LegalError, LegalSkeleton, LegalUnpublished, RelatedPolicies } from '../components/legal/LegalStates.tsx';
import { site } from '../config/seo.ts';
import useLegalPage from '../hooks/useLegalPage.ts';
import useSeo from '../hooks/useSeo.ts';
import { sectionsOf } from '../utils/legal.ts';

// /about (docs/LEGAL_PAGES.md): the text is an admin's, like the policies, shown as cards.
export default function AboutPage() {
  const { state, retry } = useLegalPage('about');
  const page = state.status === 'ready' ? state.page : null;
  const sections = useMemo(() => (page ? sectionsOf(page.content) : []), [page]);
  useSeo(page ? legalSeo(site, page) : state.status === 'unpublished' ? unpublishedSeo(site, 'About Us') : null);

  return (
    <div className="legal-page">
      {state.status === 'loading' && <LegalSkeleton />}
      {state.status === 'error' && <LegalError message={state.message} onRetry={retry} />}
      {state.status === 'unpublished' && <LegalUnpublished title="About Us" />}
      {page && (
        <>
          <header className="legal-hero legal-hero--about">
            <h1>{page.title}</h1>
            {page.description && <p>{page.description}</p>}
            <div className="legal-hero__actions">
              <Link to="/shop" className="btn btn--primary">
                <ShoppingBag size={17} aria-hidden="true" /> Start shopping
              </Link>
              <Link to="/how-it-works/seller" className="btn btn--ghost">
                <Store size={17} aria-hidden="true" /> Sell with us
              </Link>
              <Link to="/contact" className="btn btn--ghost">
                <MessageCircle size={17} aria-hidden="true" /> Contact us
              </Link>
            </div>
          </header>
          <LegalContent sections={sections} className="legal-content--cards" />
          <RelatedPolicies current="about" />
        </>
      )}
    </div>
  );
}
