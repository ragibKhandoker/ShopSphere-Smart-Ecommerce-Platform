import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { categoryUrl } from '../../utils/categories.ts';
import type { Category } from '../../types/catalog.ts';
import { fluidImg } from '../../utils/image.js';
import SectionTitle from '../common/SectionTitle.tsx';

const TILE_SIZES = '(max-width: 640px) 32vw, (max-width: 1024px) 20vw, 240px';

interface CategorySectionProps {
  categories: Category[];
}

// Photo tiles: the picture fills the tile and the name sits on a soft shade at the bottom,
// the way most large online shops show their departments.
export default function CategorySection({ categories }: CategorySectionProps) {
  return (
    <section className="section container">
      <SectionTitle eyebrow="Categories" title="Shop by Category" linkTo="/shop" linkLabel="All products" />
      <ul className="category-grid">
        {categories.map((c) => (
          <li key={c.id}>
            <Link to={categoryUrl(c)} className="category-tile">
              {c.image && <img {...fluidImg(c.image, [160, 240, 320, 480], TILE_SIZES)} alt="" loading="lazy" decoding="async" />}
              <span className="category-tile__shade" aria-hidden="true" />
              <span className="category-tile__text">
                <strong>{c.name}</strong>
                <small>
                  {c.productCount} {c.productCount === 1 ? 'product' : 'products'}
                </small>
              </span>
              <span className="category-tile__go" aria-hidden="true">
                <ArrowRight size={16} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
