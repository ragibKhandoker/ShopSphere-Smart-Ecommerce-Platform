import { Link } from 'react-router-dom';
import { fluidImg } from '../../utils/image.js';

export default function WideBanner({ banner }) {
  if (!banner) return null;
  return (
    <section className="section container">
      <div className="wide-banner">
        <img {...fluidImg(banner.image, [480, 800, 1200, 1600], '100vw')} alt="" loading="lazy" decoding="async" />
        <div className="wide-banner__content">
          <span className="wide-banner__tag">{banner.tag}</span>
          <h2>{banner.title}</h2>
          <p>{banner.subtitle}</p>
          <Link to={banner.category ? `/shop?category=${banner.category}` : '/shop'} className="btn btn--accent btn--lg">
            {banner.cta}
          </Link>
        </div>
      </div>
    </section>
  );
}
