import { ExternalLink, Package } from 'lucide-react';
import { useState } from 'react';
import type { Brand } from '../../types/brand.ts';
import { websiteLabel } from '../../utils/brands.ts';
import { productCountText } from '../../utils/categories.ts';
import { fluidImg } from '../../utils/image.js';
import BrandLogo from './BrandLogo.tsx';

/** Longer descriptions start folded to two lines. */
const LONG_TEXT = 180;

/** Banner, logo, name, number of products and the brand's own site. Laid out like a store's header. */
export default function BrandHeader({ brand }: { brand: Brand }) {
  const [broken, setBroken] = useState('');
  const [whole, setWhole] = useState(false);
  return (
    <header className="store-head brand-head">
      <div className="store-head__banner">
        {brand.banner && broken !== brand.banner && (
          <img
            {...fluidImg(brand.banner, [640, 1280, 1920], '(max-width: 1320px) 100vw, 1280px')}
            alt=""
            decoding="async"
            fetchPriority="high"
            onError={() => setBroken(brand.banner)}
          />
        )}
      </div>
      <div className="store-head__body">
        <BrandLogo name={brand.name} logo={brand.logo} size={104} className="store-head__logo" />
        <div className="store-head__text">
          <div className="store-head__name">
            <h1>{brand.name}</h1>
          </div>
          <ul className="store-head__facts">
            <li>
              <Package size={14} aria-hidden="true" /> {productCountText(brand.productCount)}
            </li>
          </ul>
          {brand.description && <p className={`store-head__about ${whole ? 'is-whole' : ''}`}>{brand.description}</p>}
          {brand.description.length > LONG_TEXT && (
            <button type="button" className="brand-head__more" onClick={() => setWhole(!whole)} aria-expanded={whole}>
              {whole ? 'Show less' : 'Read more'}
            </button>
          )}
        </div>
        {brand.website && (
          <div className="store-head__actions">
            <a
              href={brand.website}
              className="btn btn--ghost btn--sm"
              target="_blank"
              rel="noopener noreferrer nofollow"
              title={websiteLabel(brand.website)}
              aria-label={`Visit the ${brand.name} website (opens in a new tab)`}
            >
              <ExternalLink size={15} aria-hidden="true" /> Visit website
            </a>
          </div>
        )}
      </div>
    </header>
  );
}

export function BrandHeaderSkeleton() {
  return (
    <div className="store-head brand-head" aria-busy="true" aria-label="Loading brand">
      <div className="store-head__banner skeleton" />
      <div className="store-head__body">
        <span className="brand-logo store-head__logo skeleton" style={{ width: 104, height: 104 }} />
        <div className="store-head__text">
          <span className="skeleton skeleton--line" style={{ width: 220, height: 24 }} />
          <span className="skeleton skeleton--line" style={{ width: '60%' }} />
        </div>
      </div>
    </div>
  );
}
