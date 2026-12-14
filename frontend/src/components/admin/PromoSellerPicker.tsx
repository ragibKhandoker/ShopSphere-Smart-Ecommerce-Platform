import { Store } from 'lucide-react';
import { adminApi } from '../../api/adminApi.ts';
import type { PromoCode } from '../../types/coupon.ts';
import SearchPicker from './SearchPicker.tsx';

type Chosen = PromoCode['sellers'][number];

interface PromoSellerPickerProps {
  value: Chosen[];
  onChange: (sellers: Chosen[]) => void;
  disabled?: boolean;
}

const search = async (text: string) => {
  const { sellers } = await adminApi.sellers({ status: 'approved', search: text });
  return sellers.map((s) => ({ item: { id: s.id, shopName: s.seller.shopName }, detail: `${s.name} · ${s.products} ${s.products === 1 ? 'product' : 'products'}` }));
};

// The shops a promo code is for, found by the shop's name or its owner's name or email. Only approved ones can sell.
export default function PromoSellerPicker(props: PromoSellerPickerProps) {
  return (
    <SearchPicker
      {...props}
      things="shops"
      search={search}
      nameOf={(s) => s.shopName}
      photo={(_, size) => (
        <i className="promo-picker__shop" style={{ width: size, height: size }} aria-hidden="true">
          <Store size={size / 2} />
        </i>
      )}
    />
  );
}
