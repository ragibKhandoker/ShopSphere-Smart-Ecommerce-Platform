import { useEffect } from 'react';

const DEFAULT_TITLE = 'ShopSphere | Online Shopping in Bangladesh';

/**
 * Title, meta description and canonical link of the open page, put back when it closes.
 * `canonicalPath` leaves out filters and sorting, so search engines index one page.
 */
export default function useSeo({ title, description, canonicalPath }: { title?: string; description?: string; canonicalPath?: string }) {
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
}
