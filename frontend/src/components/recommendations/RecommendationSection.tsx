import { AlertTriangle, type LucideIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { RecommendedProduct } from '../../types/recommendation.ts';
import ProductCard from '../product/ProductCard.tsx';
import ProductCarousel from '../shelves/ProductCarousel.tsx';
import ShelfEmptyState from '../shelves/ShelfEmptyState.tsx';
import ShelfSkeleton from '../shelves/ShelfSkeleton.tsx';

interface RecommendationSectionProps {
  id: string;
  title: string;
  subtitle: string;
  icon: LucideIcon;
  items: RecommendedProduct[] | undefined;
  loading: boolean;
  error: string;
  onRetry: () => void;
  /** Shown when there is nothing; without it an empty section isn't shown at all. */
  empty?: { title: string; text: string; link?: { to: string; label: string } };
  more?: { to: string; label: string };
}

/** A row of recommended products on the product page: the shop's own cards, with why each is shown. */
export default function RecommendationSection({ id, title, subtitle, icon, items, loading, error, onRetry, empty, more }: RecommendationSectionProps) {
  if (!loading && !error && !items?.length && !empty) return null;

  let body;
  if (loading) body = <ShelfSkeleton count={5} />;
  else if (error) body = <ShelfEmptyState icon={AlertTriangle} title={`Couldn’t load ${title.toLowerCase()}`} text={error} onRetry={onRetry} />;
  else if (!items?.length && empty) body = <ShelfEmptyState icon={icon} title={empty.title} text={empty.text} link={empty.link} />;
  else {
    body = (
      <ProductCarousel label={title}>
        {(items ?? []).map((r) => (
          <ProductCard key={r.product.id} product={r.product} showAvailability extra={<p className="rec-reason">{r.reason}</p>} />
        ))}
      </ProductCarousel>
    );
  }

  return (
    <section className="pdp__recs" aria-labelledby={id}>
      <div className="pdp__related-head">
        <div>
          <h2 id={id}>{title}</h2>
          <p className="pdp__recs-sub">{subtitle}</p>
        </div>
        {more && !loading && Boolean(items?.length) && <Link to={more.to}>{more.label}</Link>}
      </div>
      {body}
    </section>
  );
}
