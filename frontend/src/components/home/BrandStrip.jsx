import { Link } from 'react-router-dom';
import { brandUrl } from '../../utils/brands.ts';
import BrandLogo from '../brand/BrandLogo.tsx';

export default function BrandStrip({ brands }) {
  if (!brands.length) return null;
  // Duplicate the list so the marquee loops seamlessly.
  const loop = [...brands, ...brands];
  return (
    <section className="section container">
      <div className="brands">
        <h3 className="brands__title">
          Top Brands
          <Link to="/brands">See all</Link>
        </h3>
        <div className="brands__track-wrap">
          <div className="brands__track">
            {loop.map((b, i) => (
              <Link key={`${b.name}-${i}`} to={b.slug ? brandUrl(b.slug) : `/shop?q=${encodeURIComponent(b.name)}`} className="brand-chip">
                {b.logo && <BrandLogo name={b.name} logo={b.logo} size={34} />}
                {b.name}
              </Link>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
