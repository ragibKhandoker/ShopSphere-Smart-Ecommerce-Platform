import { Link } from 'react-router-dom';

export default function Logo({ light = false }) {
  return (
    <Link to="/" className={`logo ${light ? 'logo--light' : ''}`} aria-label="ShopSphere home">
      <span className="logo__text">
        Shop<span>Sphere</span>
      </span>
    </Link>
  );
}
