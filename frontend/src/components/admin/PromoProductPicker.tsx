import { Loader2, Plus, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { productAdminApi } from '../../api/productAdminApi.ts';
import type { PromoCode } from '../../types/coupon.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatPrice } from '../../utils/format.js';
import ItemPhoto from '../orders/ItemPhoto.tsx';

type Chosen = PromoCode['products'][number];

interface PromoProductPickerProps {
  value: Chosen[];
  onChange: (products: Chosen[]) => void;
  disabled?: boolean;
}

// The products a promo code is for: search by name, brand or SKU, and add them one by one.
export default function PromoProductPicker({ value, onChange, disabled = false }: PromoProductPickerProps) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<(Chosen & { price: number })[] | null>(null);
  const [error, setError] = useState('');
  const query = text.trim();

  useEffect(() => {
    setFound(null);
    setError('');
    if (query.length < 2) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      productAdminApi
        .list({ search: query, limit: 8 })
        .then((res) => {
          if (!cancelled) setFound(res.products.map((p) => ({ id: p.id, title: p.title, image: p.image ?? '', price: p.price })));
        })
        .catch((err) => !cancelled && setError(readApiError(err).message));
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  const chosen = new Set(value.map((p) => p.id));

  return (
    <div className="promo-picker">
      {value.length > 0 && (
        <ul className="promo-picker__chosen" aria-label="Chosen products">
          {value.map((p) => (
            <li key={p.id}>
              <ItemPhoto image={p.image} size={32} />
              <span>{p.title}</span>
              <button type="button" onClick={() => onChange(value.filter((x) => x.id !== p.id))} disabled={disabled} aria-label={`Remove ${p.title}`}>
                <X size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="seller-search">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          value={text}
          onChange={(e) => setText(e.target.value)}
          // Enter would send the whole form.
          onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
          placeholder="Search products to add"
          aria-label="Search products to add"
          maxLength={80}
          disabled={disabled}
        />
      </div>

      <div role="status">
        {error ? (
          <p className="field__error">{error}</p>
        ) : query.length < 2 ? null : !found ? (
          <p className="promo-picker__note">
            <Loader2 size={14} className="spin" aria-hidden="true" /> Searching…
          </p>
        ) : (
          found.length === 0 && <p className="promo-picker__note">No products match “{query}”.</p>
        )}
      </div>
      {found && found.length > 0 && (
        <ul className="promo-picker__found" aria-label="Products found">
          {found.map(({ price, ...p }) => (
            <li key={p.id}>
              <button type="button" onClick={() => onChange([...value, p])} disabled={disabled || chosen.has(p.id)}>
                <ItemPhoto image={p.image} size={36} />
                <span>
                  {p.title}
                  <small>{formatPrice(price)}</small>
                </span>
                {chosen.has(p.id) ? <em>Added</em> : <Plus size={16} aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
