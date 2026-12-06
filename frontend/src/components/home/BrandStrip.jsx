import { Link } from 'react-router-dom';

export default function BrandStrip({ brands }) {
  if (!brands.length) return null;
  // Duplicate the list so the marquee loops seamlessly.
  const loop = [...brands, ...brands];
  return (
    <section className="section container">
      <div className="brands">
        <h3 className="brands__title">Top Brands</h3>
        <div className="brands__track-wrap">
          <div className="brands__track">
            {loop.map((b, i) => (
              <Link key={`${b.name}-${i}`} to={`/shop?q=${encodeURIComponent(b.name)}`} className="brand-chip">
                {b.name}
              </Link>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
