import { Printer, ScrollText } from 'lucide-react';
import { useEffect, useMemo, type ReactNode } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { legalSeo, notFoundSeo, unpublishedSeo } from '../../seo/pages.mjs';
import LegalContent from '../components/legal/LegalContent.tsx';
import { LegalError, LegalSkeleton, LegalUnpublished, RelatedPolicies } from '../components/legal/LegalStates.tsx';
import LegalToc from '../components/legal/LegalToc.tsx';
import { site } from '../config/seo.ts';
import useLegalPage from '../hooks/useLegalPage.ts';
import useSeo from '../hooks/useSeo.ts';
import { LEGAL_LINKS, sectionsOf } from '../utils/legal.ts';
import { formatDate } from '../utils/orderStatus.ts';

interface Props {
  /** One of the standard pages. Without it: the page of the address, /legal/:slug. */
  slug?: string;
  /** Shown while the page isn't published, instead of "being prepared". */
  fallback?: ReactNode;
}

// The policies: /privacy-policy, /return-refund-policy, /terms-and-conditions, /seller-policy and /legal/:slug
// (docs/LEGAL_PAGES.md).
export default function LegalDocumentPage({ slug: fixed, fallback }: Props) {
  const params = useParams();
  const { hash } = useLocation();
  const slug = fixed ?? params.slug ?? '';
  const { state, retry } = useLegalPage(slug);
  const page = state.status === 'ready' ? state.page : null;
  const sections = useMemo(() => (page ? sectionsOf(page.content) : []), [page]);
  const label = LEGAL_LINKS.find((l) => l.slug === slug)?.label;

  // With a fallback the address has its own fixed tags (seo/config.mjs).
  useSeo(page ? legalSeo(site, page) : state.status === 'unpublished' && !fallback ? (label ? unpublishedSeo(site, label) : notFoundSeo(site)) : null);

  // A link to a section: its text has only just arrived.
  useEffect(() => {
    if (!page || !hash) return;
    let id = hash.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      // As it is.
    }
    document.getElementById(id)?.scrollIntoView();
  }, [page, hash]);

  if (state.status === 'unpublished' && fallback) return <>{fallback}</>;
  return (
    <div className="legal-page">
      {state.status === 'loading' && <LegalSkeleton />}
      {state.status === 'error' && <LegalError message={state.message} onRetry={retry} />}
      {state.status === 'unpublished' && <LegalUnpublished title={label} />}
      {page && (
        <>
          <header className="legal-hero">
            <span className="legal-hero__icon" aria-hidden="true">
              <ScrollText size={24} />
            </span>
            <h1>{page.title}</h1>
            {page.description && <p>{page.description}</p>}
            <div className="legal-hero__meta">
              <span>
                Last updated <time dateTime={page.publishedAt}>{formatDate(page.publishedAt)}</time>
              </span>
              <span>Version {page.version}</span>
              <button type="button" onClick={() => window.print()}>
                <Printer size={14} aria-hidden="true" /> Print
              </button>
            </div>
          </header>
          <div className="legal-layout">
            <LegalToc sections={sections} />
            <div className="legal-main">
              <article>
                <LegalContent sections={sections} />
              </article>
              <RelatedPolicies current={slug} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
