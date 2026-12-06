import { Link } from 'react-router-dom';
import { fluidImg } from '../../utils/image.js';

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
            <img
              {...fluidImg(b.image, [400, 600, 800, 1000], '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw')}
              alt=""
              loading="lazy"
              decoding="async"
            />
            <div className="promo-card__content">
              <span className="promo-card__tag">{b.tag}</span>
              <h3>{b.title}</h3>
              <span className="promo-card__cta">
                {b.cta}
              </span>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
}
