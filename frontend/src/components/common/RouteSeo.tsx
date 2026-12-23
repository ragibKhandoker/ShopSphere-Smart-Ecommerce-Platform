import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { fixedSeo, homeSeo, type PageSeo } from '../../../seo/pages.mjs';
import { site } from '../../config/seo.ts';
import { hasServerTags, setRouteSeo } from '../../utils/seoHead.ts';

/**
 * The search and sharing tags of the open address (docs/SEO.md): fixed pages have theirs in seo/config.mjs, private ones
 * are kept out of search results. Pages from the database add their own once loaded (hooks/useSeo.ts).
 * Goes before the routes: its effect runs before the page's.
 */
export default function RouteSeo() {
  const { pathname, search } = useLocation();
  const shown = useRef<string | null>(null);

  useEffect(() => {
    const fixed = fixedSeo(site, pathname, new URLSearchParams(search));
    const first = shown.current === null;
    const moved = shown.current !== pathname;
    shown.current = pathname;
    // A crawler's page came with its tags: nothing weaker replaces them while the page loads.
    if (first && !fixed && hasServerTags()) return;
    const unknown: PageSeo = { title: homeSeo(site).title, index: true };
    setRouteSeo(fixed ?? unknown, moved || Boolean(fixed?.index));
  }, [pathname, search]);

  return null;
}
