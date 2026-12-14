import { BadgeCheck, Building2, CalendarDays, MapPin, Tag } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { PublicStore } from '../../types/store.ts';
import { fluidImg } from '../../utils/image.js';
import { businessTypeLabel, memberSince } from '../../utils/stores.ts';
import StoreLogo from './StoreLogo.tsx';

interface StoreHeaderProps {
  store: Omit<PublicStore, 'slug' | 'contactEmail' | 'contactPhone'>;
  /** Follow, contact… */
  actions?: ReactNode;
  /** 'h1' on the store's own page. */
  heading?: 'h1' | 'h3';
}

/** Banner, logo, name and the main facts. Also the preview in the seller's shop settings. */
export default function StoreHeader({ store, actions, heading: Heading = 'h1' }: StoreHeaderProps) {
  const [broken, setBroken] = useState('');
  return (
    <header className="store-head">
      <div className="store-head__banner">
        {store.banner && broken !== store.banner && (
          <img
            {...fluidImg(store.banner, [640, 1280, 1920], '(max-width: 1320px) 100vw, 1280px')}
            alt=""
            decoding="async"
            onError={() => setBroken(store.banner)}
          />
        )}
      </div>
      <div className="store-head__body">
        <StoreLogo name={store.shopName} logo={store.logo} size={104} className="store-head__logo" />
        <div className="store-head__text">
          <div className="store-head__name">
            <Heading>{store.shopName}</Heading>
            {store.isVerified && (
              <span className="pdp__seller-badge">
                <BadgeCheck size={14} aria-hidden="true" /> Verified seller
              </span>
            )}
          </div>
          <ul className="store-head__facts">
            {store.category && (
              <li>
                <Tag size={14} aria-hidden="true" /> {store.category.name}
              </li>
            )}
            <li>
              <Building2 size={14} aria-hidden="true" /> {businessTypeLabel(store.businessType)}
            </li>
            {store.location && (
              <li>
                <MapPin size={14} aria-hidden="true" /> {store.location}
              </li>
            )}
            <li>
              <CalendarDays size={14} aria-hidden="true" /> Member since {memberSince(store.memberSince)}
            </li>
          </ul>
          {store.description && <p className="store-head__about">{store.description}</p>}
        </div>
        {actions && <div className="store-head__actions">{actions}</div>}
      </div>
    </header>
  );
}
