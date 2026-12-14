import { Link } from 'react-router-dom';
import type { StoreTab } from '../../types/store.ts';
import { storeUrl } from '../../utils/stores.ts';

const TABS: { tab: StoreTab; label: string }[] = [
  { tab: 'products', label: 'Products' },
  { tab: 'categories', label: 'Categories' },
  { tab: 'reviews', label: 'Reviews' },
  { tab: 'about', label: 'About store' },
];

/** Links, so a tab can be shared and the Back button works. */
export default function StoreTabs({ slug, open, counts }: { slug: string; open: StoreTab; counts: Partial<Record<StoreTab, number>> }) {
  return (
    <nav className="store-tabs" aria-label="Store sections">
      {TABS.map(({ tab, label }) => (
        <Link key={tab} to={storeUrl(slug, tab)} className={tab === open ? 'is-active' : ''} aria-current={tab === open ? 'page' : undefined}>
          {label}
          {counts[tab] ? <span>{counts[tab].toLocaleString('en-IN')}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
