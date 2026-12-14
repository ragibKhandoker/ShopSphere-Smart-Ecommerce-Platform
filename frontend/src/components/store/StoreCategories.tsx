import { AlertCircle, Shapes } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { storeApi } from '../../api/storeApi.ts';
import { useCategories } from '../../context/CategoryContext.tsx';
import useApi from '../../hooks/useApi.js';
import { productCountText } from '../../utils/categories.ts';
import { storeUrl } from '../../utils/stores.ts';
import { EmptyState } from '../account/AccountPanel.tsx';
import CategoryImage from '../category/CategoryImage.tsx';

/** The categories this store has products in; each opens the products filtered to it. */
export default function StoreCategories({ slug }: { slug: string }) {
  const { tree } = useCategories();
  const [attempt, setAttempt] = useState(0);
  const { data, loading, error } = useApi(() => storeApi.products(slug, { facets: true, limit: 1 }), [slug, attempt]);

  if (error) {
    return (
      <EmptyState
        icon={<AlertCircle size={26} />}
        title="Couldn’t load the categories"
        action={
          <button type="button" className="btn btn--ghost" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        }
      >
        {error}
      </EmptyState>
    );
  }
  if (loading || !data || (data.total > 0 && !tree.length)) {
    return (
      <div className="store-cats" aria-busy="true" aria-label="Loading categories">
        {[1, 2, 3].map((n) => (
          <span key={n} className="skeleton store-cats__loading" />
        ))}
      </div>
    );
  }

  const counts = new Map((data.facets?.categories ?? []).map((c) => [c.slug, c.count]));
  const mains = tree.filter((c) => counts.has(c.slug));
  const to = (category: string) => `${storeUrl(slug)}?category=${encodeURIComponent(category)}`;

  if (!mains.length) {
    return (
      <EmptyState icon={<Shapes size={26} />} title="No categories yet">
        Categories appear here once the store lists products.
      </EmptyState>
    );
  }
  return (
    <ul className="store-cats">
      {mains.map((c) => (
        <li key={c.id}>
          <Link to={to(c.slug)} className="store-cats__main">
            <CategoryImage image={c.image} size={64} />
            <span>
              <strong>{c.name}</strong>
              <small>{productCountText(counts.get(c.slug) ?? 0)}</small>
            </span>
          </Link>
          {c.children.some((s) => counts.has(s.slug)) && (
            <div className="store-cats__subs">
              {c.children
                .filter((s) => counts.has(s.slug))
                .map((s) => (
                  <Link key={s.id} to={to(s.slug)}>
                    {s.name} <small>{counts.get(s.slug)}</small>
                  </Link>
                ))}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
