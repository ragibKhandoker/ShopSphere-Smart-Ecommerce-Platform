import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';

export default function PromoBanners({ banners }) {
  if (!banners.length) return null;
  return (
    <section className="section container">
      <div className="promo-grid">
        {banners.map((b) => (
          <Link
            key={b._id}
            to={b.category ? `/shop?category=${b.category}` : '/shop?deal=flash'}
            className={`promo-card promo-card--${b.theme}`}
          >
            <img src={b.image} alt="" loading="lazy" />
            <div className="promo-card__content">
              <span className="promo-card__tag">{b.tag}</span>
              <h3>{b.title}</h3>
              <span className="promo-card__cta">
                {b.cta} <ArrowRight size={16} />
              </span>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
