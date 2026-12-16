import { Layers, Users } from 'lucide-react';
import useRecommendations from '../../hooks/useRecommendations.ts';
import type { Breadcrumb } from '@shopsphere/shared';
import type { Product } from '../../types/catalog.ts';
import { categoryUrl } from '../../utils/categories.ts';
import FrequentlyBoughtTogether from './FrequentlyBoughtTogether.tsx';
import RecommendationSection from './RecommendationSection.tsx';

interface ProductRecommendationsProps {
  product: Product;
  /** The product's own category, for "See all". */
  category?: Breadcrumb;
}

/**
 * Under the product's details: Frequently Bought Together, Similar Products and Customers Also Bought,
 * from one request. The server makes sure no product is in two sections (docs/RECOMMENDATIONS.md).
 */
export default function ProductRecommendations({ product, category }: ProductRecommendationsProps) {
  const recs = useRecommendations(product.id);
  const more = category ? { to: categoryUrl(category), label: `More in ${category.name}` } : { to: '/shop', label: 'Browse the shop' };

  return (
    <>
      {recs.loading ? (
        <div className="fbt fbt--loading skeleton" aria-busy="true" aria-label="Loading items bought together" />
      ) : (
        recs.frequentlyBoughtTogether && <FrequentlyBoughtTogether key={product.id} data={recs.frequentlyBoughtTogether} />
      )}

      <RecommendationSection
        id="recs-similar"
        title="Similar Products"
        subtitle="Matched on category, tags, price, brand and features"
        icon={Layers}
        items={recs.similar}
        loading={recs.loading}
        error={recs.error}
        onRetry={recs.retry}
        empty={{ title: 'No similar products yet', text: 'We couldn’t find products close enough to this one. Have a look around the shop.', link: more }}
        more={more}
      />

      {/* Only when there are customers behind it: never an empty or invented section. */}
      <RecommendationSection
        id="recs-also-bought"
        title="Customers Also Bought"
        subtitle="Other products bought by customers who bought this one"
        icon={Users}
        items={recs.customersAlsoBought}
        loading={false}
        error=""
        onRetry={recs.retry}
      />
    </>
  );
}
