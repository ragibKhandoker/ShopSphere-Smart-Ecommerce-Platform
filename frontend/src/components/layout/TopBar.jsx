import { Mail, Phone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { announcements, store } from '../../data/siteContent.js';

export default function TopBar() {
  const [i, setI] = useState(0);

  useEffect(() => {
    const t = setInterval(() => setI((n) => (n + 1) % announcements.length), 4000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="topbar">
      <div className="container topbar__inner">
        <div className="topbar__contact">
          <a href={`tel:${store.hotline.replace(/[^+\d]/g, '')}`}>
            <Phone size={14} /> {store.hotline}
          </a>
          <a href={`mailto:${store.email}`}>
            <Mail size={14} /> {store.email}
          </a>
        </div>
        <p className="topbar__announcement" key={i}>
          {announcements[i]}
        </p>
        <div className="topbar__links">
          <a href="#">Track Order</a>
          <a href="#">Help Center</a>
          <span>EN | ৳ BDT</span>
        </div>
      </div>
    </div>
  );
}
