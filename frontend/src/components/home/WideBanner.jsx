import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';

export default function WideBanner({ banner }) {
  if (!banner) return null;
  return (
    <section className="section container">
      <div className="wide-banner">
        <img src={banner.image} alt="" loading="lazy" />
        <div className="wide-banner__content">
          <span className="wide-banner__tag">{banner.tag}</span>
          <h2>{banner.title}</h2>
          <p>{banner.subtitle}</p>
          <Link to={banner.category ? `/shop?category=${banner.category}` : '/shop'} className="btn btn--accent btn--lg">
            {banner.cta} <ArrowRight size={18} />
          </Link>
        </div>
      </div>
    </section>
  );
}
