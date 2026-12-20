import { useEffect } from 'react';
import { assetUrl } from '../utils/assetUrl.ts';

const DEFAULT_TITLE = 'ShopSphere | Online Shopping in Bangladesh';

interface Seo {
  title?: string;
  description?: string;
  canonicalPath?: string;
  /** Shown with the link when the page is shared. */
  image?: string;
  /** Open Graph type: 'product' on a product page. */
  type?: 'website' | 'product';
  /** For a page that doesn't exist: the app itself is always answered with 200, so nothing else says so. */
  noIndex?: boolean;
}

/**
 * Title, meta description, canonical link and share preview (Open Graph) of the open page, put back when it closes.
 * `canonicalPath` leaves out filters and sorting, so search engines index one page.
 */
export default function useSeo({ title, description, canonicalPath, image, type = 'website', noIndex }: Seo) {
  useEffect(() => {
    if (!title) return;
    document.title = title;
    return () => {
      document.title = DEFAULT_TITLE;
    };
  }, [title]);

  useEffect(() => {
    const meta = document.head.querySelector('meta[name="description"]');
    if (!description || !meta) return;
    const before = meta.getAttribute('content') ?? '';
    meta.setAttribute('content', description);
    return () => meta.setAttribute('content', before);
  }, [description]);

  useEffect(() => {
    if (!canonicalPath) return;
    const link = document.createElement('link');
    link.rel = 'canonical';
    link.href = `${window.location.origin}${canonicalPath}`;
    document.head.append(link);
    return () => link.remove();
  }, [canonicalPath]);

  useEffect(() => {
    const tags: [attribute: 'property' | 'name', key: string, content: string][] = [];
    if (title && canonicalPath) {
      const { origin } = window.location;
      tags.push(
        ['property', 'og:site_name', 'ShopSphere'],
        ['property', 'og:type', type],
        ['property', 'og:title', title],
        ['property', 'og:url', `${origin}${canonicalPath}`],
        ['name', 'twitter:card', image ? 'summary_large_image' : 'summary'],
        ['name', 'twitter:title', title],
      );
      if (description) tags.push(['property', 'og:description', description], ['name', 'twitter:description', description]);
      if (image) {
        const src = new URL(assetUrl(image), origin).href;
        tags.push(['property', 'og:image', src], ['name', 'twitter:image', src]);
      }
    }
    if (noIndex) tags.push(['name', 'robots', 'noindex']);
    const added = tags.map(([attribute, key, content]) => {
      const meta = document.createElement('meta');
      meta.setAttribute(attribute, key);
      meta.content = content;
      return meta;
    });
    document.head.append(...added);
    return () => added.forEach((meta) => meta.remove());
  }, [title, description, canonicalPath, image, type, noIndex]);
}
