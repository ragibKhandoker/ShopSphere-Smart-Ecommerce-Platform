import { Link } from 'react-router-dom';
import { fluidImg } from '../../utils/image.js';
import SectionTitle from '../common/SectionTitle.jsx';

export default function CategorySection({ categories }) {
  return (
    <section className="section container">
      <SectionTitle eyebrow="Categories" title="Shop by Category" linkTo="/shop" linkLabel="All products" />
      <div className="category-grid">
        {categories.map((c) => (
          <Link key={c.slug} to={`/shop?category=${c.slug}`} className="category-tile">
            <div className="category-tile__media">
              <img
                {...fluidImg(c.image, [120, 180, 240, 360], '(max-width: 640px) 30vw, (max-width: 1024px) 18vw, 200px')}
                alt={c.name}
                loading="lazy"
                decoding="async"
              />
            </div>
            <h3>{c.name}</h3>
            <span>{c.productCount} Products</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
