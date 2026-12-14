import { Mail, Phone } from 'lucide-react';
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import type { PublicStore } from '../../types/store.ts';
import { businessTypeLabel, memberSince } from '../../utils/stores.ts';
import AccountPanel from '../account/AccountPanel.tsx';

/** What the seller says about the store, and how to reach them. */
export default function StoreAbout({ store }: { store: PublicStore }) {
  // "Contact seller" leads to #contact, also when this tab is open already.
  const { hash, key } = useLocation();
  useEffect(() => {
    if (hash === '#contact') document.getElementById('contact')?.scrollIntoView({ block: 'center' });
  }, [hash, key]);

  const facts: [string, string][] = [
    ['Main category', store.category?.name ?? ''],
    ['Business type', businessTypeLabel(store.businessType)],
    ['Location', store.location],
    ['Member since', memberSince(store.memberSince)],
    ['Status', store.isVerified ? 'Verified by ShopSphere' : ''],
  ];
  return (
    <div className="store-about">
      <AccountPanel title={`About ${store.shopName}`}>
        <p className="store-about__text">{store.description || 'The seller hasn’t added a description yet.'}</p>
        <dl className="info-list">
          {facts
            .filter(([, value]) => value)
            .map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
        </dl>
      </AccountPanel>
      <AccountPanel id="contact" title="Contact seller">
        {store.contactEmail || store.contactPhone ? (
          <ul className="store-contact">
            {store.contactEmail && (
              <li>
                <a href={`mailto:${store.contactEmail}`}>
                  <Mail size={18} aria-hidden="true" />
                  <span>
                    <small>Email</small>
                    {store.contactEmail}
                  </span>
                </a>
              </li>
            )}
            {store.contactPhone && (
              <li>
                <a href={`tel:${store.contactPhone}`}>
                  <Phone size={18} aria-hidden="true" />
                  <span>
                    <small>Phone</small>
                    {store.contactPhone}
                  </span>
                </a>
              </li>
            )}
          </ul>
        ) : (
          <p className="store-about__text">This seller hasn’t shared contact details.</p>
        )}
      </AccountPanel>
    </div>
  );
}
