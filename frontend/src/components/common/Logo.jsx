import { ShoppingBag } from 'lucide-react';
import { Link } from 'react-router-dom';

export default function Logo({ light = false }) {
  return (
    <Link to="/" className={`logo ${light ? 'logo--light' : ''}`} aria-label="ShopSphere home">
      <span className="logo__mark">
        <ShoppingBag size={20} strokeWidth={2.4} />
      </span>
      <span className="logo__text">
        Shop<span>Sphere</span>
      </span>
    </Link>
  );
}
