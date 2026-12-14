import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import PromoCodeList from '../../components/admin/PromoCodeList.tsx';
import PromoCodeOverview from '../../components/admin/PromoCodeOverview.tsx';
import WelcomeCoupons from '../../components/admin/WelcomeCoupons.tsx';

// /admin/coupons: the promo codes anyone can use; ?tab=welcome: the personal coupons of new members.
export default function AdminCouponsPage() {
  const [params] = useSearchParams();
  const welcome = params.get('tab') === 'welcome';
  const [version, setVersion] = useState(0);
  const onChanged = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    document.title = `${welcome ? 'Welcome coupons' : 'Promo codes'} | ShopSphere admin`;
  }, [welcome]);

  const tab = (to: string, label: string, open: boolean) => (
    <Link to={to} className={open ? 'is-active' : ''} aria-current={open ? 'page' : undefined}>
      {label}
    </Link>
  );
  return (
    <div className="acc-stack">
      <nav className="admin-filters cancel-tabs cpn-tabs" aria-label="Coupons">
        {tab('/admin/coupons', 'Promo codes', !welcome)}
        {tab('/admin/coupons?tab=welcome', 'Welcome coupons', welcome)}
      </nav>
      {welcome ? (
        <WelcomeCoupons />
      ) : (
        <>
          <PromoCodeOverview version={version} />
          <PromoCodeList onChanged={onChanged} />
        </>
      )}
    </div>
  );
}
