import { homeSeo, headTags, type PageSeo } from '../../seo/pages.mjs';
import { jsonForScript } from '../../seo/text.mjs';
import { site } from '../config/seo.ts';

// The search and sharing tags in <head> (docs/SEO.md): one title, description, canonical link and so on at a time.
// The route's own come first (components/common/RouteSeo.tsx); a page that knows more, like a product's, puts its own
// on top while it is open (hooks/useSeo.ts).

let route: PageSeo = homeSeo(site);
let page: PageSeo | null = null;

const managed = 'data-seo';

const write = (seo: PageSeo, withTitle: boolean) => {
  const { title, canonical, meta, jsonLd } = headTags(site, seo);
  if (withTitle) document.title = title;

  const { head } = document;
  const wanted = new Set(meta.map(([attribute, key]) => `${attribute}:${key}`));
  const seen = new Set<string>();
  for (const el of head.querySelectorAll<HTMLMetaElement>('meta[name="description"], meta[name="robots"], meta[name^="twitter:"], meta[property^="og:"], meta[property^="product:"]')) {
    const attribute = el.hasAttribute('property') ? 'property' : 'name';
    const key = `${attribute}:${el.getAttribute(attribute)}`;
    if (!wanted.has(key) || seen.has(key)) el.remove();
    seen.add(key);
  }
  for (const [attribute, key, content] of meta) {
    let el = head.querySelector(`meta[${attribute}="${key}"]`);
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute(attribute, key);
      head.append(el);
    }
    el.setAttribute(managed, '');
    el.setAttribute('content', content);
  }

  head.querySelectorAll(`link[rel="canonical"], script[${managed}]`).forEach((el) => el.remove());
  if (canonical) {
    const link = document.createElement('link');
    link.rel = 'canonical';
    link.href = canonical;
    link.setAttribute(managed, '');
    head.append(link);
  }
  for (const data of jsonLd) {
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.setAttribute(managed, '');
    // Text, never HTML: and escaped, so what is read back from the page is as safe as what the server sends.
    script.textContent = jsonForScript(data);
    head.append(script);
  }
};

/** The tags of the open address, until its page has better ones. withTitle: false keeps a title the page gave itself. */
export const setRouteSeo = (seo: PageSeo, withTitle: boolean) => {
  route = seo;
  if (!page) write(seo, withTitle);
};

/** The open page's own tags. Returns what puts the route's back. */
export const setPageSeo = (seo: PageSeo) => {
  page = seo;
  write(seo, true);
  return () => {
    if (page !== seo) return;
    page = null;
    write(route, true);
  };
};

/** Did the server already write this page's tags (what crawlers get)? They stay until the page has its own. */
export const hasServerTags = () => Boolean(document.head.querySelector(`[${managed}]`));
