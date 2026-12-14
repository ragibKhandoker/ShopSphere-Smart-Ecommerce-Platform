import { productAdminApi } from '../../api/productAdminApi.ts';
import type { PromoCode } from '../../types/coupon.ts';
import { formatPrice } from '../../utils/format.js';
import ItemPhoto from '../orders/ItemPhoto.tsx';
import SearchPicker from './SearchPicker.tsx';

type Chosen = PromoCode['products'][number];

interface PromoProductPickerProps {
  value: Chosen[];
  onChange: (products: Chosen[]) => void;
  disabled?: boolean;
}

const search = async (text: string) => {
  const { products } = await productAdminApi.list({ search: text, limit: 8 });
  return products.map((p) => ({ item: { id: p.id, title: p.title, image: p.image ?? '' }, detail: formatPrice(p.price) }));
};

// The products a promo code is for, found by name, brand or SKU.
export default function PromoProductPicker(props: PromoProductPickerProps) {
  return <SearchPicker {...props} things="products" search={search} nameOf={(p) => p.title} photo={(p, size) => <ItemPhoto image={p.image} size={size} />} />;
}
