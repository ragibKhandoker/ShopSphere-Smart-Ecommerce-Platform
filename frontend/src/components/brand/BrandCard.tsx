import { Link } from 'react-router-dom';
import type { Brand } from '../../types/brand.ts';
import { brandUrl } from '../../utils/brands.ts';
import { productCountText } from '../../utils/categories.ts';
import BrandLogo from './BrandLogo.tsx';

/** A brand in the list of brands; the whole card opens its page. */
export default function BrandCard({ brand }: { brand: Brand }) {
  return (
    <article className="brand-card">
      <BrandLogo name={brand.name} logo={brand.logo} size={84} />
      <h2>
        <Link to={brandUrl(brand.slug)}>{brand.name}</Link>
      </h2>
      {brand.description && <p>{brand.description}</p>}
      <small>{productCountText(brand.productCount)}</small>
    </article>
  );
}

export function BrandCardSkeleton() {
  return (
    <div className="brand-card">
      <span className="brand-logo skeleton" style={{ width: 84, height: 84 }} />
      <span className="skeleton skeleton--line" style={{ width: '55%', height: 18 }} />
      <span className="skeleton skeleton--line" style={{ width: '85%' }} />
      <span className="skeleton skeleton--line" style={{ width: '35%' }} />
    </div>
  );
}
