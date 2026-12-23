import { useEffect } from 'react';
import type { PageSeo } from '../../seo/pages.mjs';
import { setPageSeo } from '../utils/seoHead.ts';

/**
 * Title, description, canonical link, share preview and structured data of the open page, from one of the builders in
 * seo/pages.mjs (docs/SEO.md); the route's own come back when it closes. null: not known yet, e.g. still loading.
 */
export default function useSeo(seo: PageSeo | null) {
  // By content: the builders make a new object every time.
  const key = seo && JSON.stringify(seo);
  useEffect(() => {
    if (key) return setPageSeo(JSON.parse(key) as PageSeo);
  }, [key]);
}
