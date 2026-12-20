import { ChevronDown } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { announcements, store } from '../../data/siteContent.js';
import useWelcomeOffer from '../../hooks/useWelcomeOffer.ts';
import { formatPrice } from '../../utils/format.js';

export default function TopBar() {
  const [i, setI] = useState(0);
  const offer = useWelcomeOffer();
  const messages = offer
    ? [...announcements, `New here? Sign up for ${offer.discountPercent}% off, up to ${formatPrice(offer.maxDiscount)}`]
    : announcements;

  useEffect(() => {
    const t = setInterval(() => setI((n) => n + 1), 4500);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="topbar">
      <div className="container topbar__inner">
        <p className="topbar__announcement" key={i}>
          {messages[i % messages.length]}
        </p>

        <nav className="topbar__links" aria-label="Customer help">
          <a href={`tel:${store.hotline.replace(/[^+\d]/g, '')}`} className="topbar__hotline">
            Call {store.hotline}
          </a>
          <a href="#">
            Track Order
          </a>
          <a href="#">
            Store Locator
          </a>
          <Link to="/how-it-works">How It Works</Link>
          <a href="#">
            Help Center
          </a>
          <span className="topbar__divider" aria-hidden="true" />
          <button type="button" className="topbar__select">
            English <ChevronDown size={13} />
          </button>
          <button type="button" className="topbar__select">
            BDT ৳ <ChevronDown size={13} />
          </button>
        </nav>
      </div>
    </div>
  );
}
