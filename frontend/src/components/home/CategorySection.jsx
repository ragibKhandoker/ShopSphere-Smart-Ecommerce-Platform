import { Link } from 'react-router-dom';
import SectionTitle from '../common/SectionTitle.jsx';

export default function CategorySection({ categories }) {
  return (
    <section className="section container">
      <SectionTitle eyebrow="Categories" title="Shop by Category" linkTo="/shop" linkLabel="All products" />
      <div className="category-grid">
        {categories.map((c) => (
          <Link key={c.slug} to={`/shop?category=${c.slug}`} className="category-tile">
            <div className="category-tile__media">
              <img src={c.image} alt={c.name} loading="lazy" />
            </div>
            <h3>{c.name}</h3>
            <span>{c.productCount} Products</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
