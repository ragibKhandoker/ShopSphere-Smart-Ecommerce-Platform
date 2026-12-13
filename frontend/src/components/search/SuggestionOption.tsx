import { ImageOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import type { SearchSuggestion } from '../../types/catalog.ts';
import { notOrderable } from '../../utils/availability.ts';
import { formatPrice } from '../../utils/format.js';
import { fixedImg } from '../../utils/image.js';
import Highlight from './Highlight.tsx';

interface SuggestionOptionProps {
  id: string;
  product: SearchSuggestion;
  search: string;
  selected: boolean;
  onOpen: () => void;
}

/** One product in the list under the search box. The focus stays in the box, so it can't be tabbed to. */
export default function SuggestionOption({ id, product, search, selected, onOpen }: SuggestionOptionProps) {
  const row = useRef<HTMLAnchorElement>(null);
  const [noImage, setNoImage] = useState(!product.image);
  useEffect(() => {
    if (selected) row.current?.scrollIntoView({ block: 'nearest' });
  }, [selected]);

  const unavailable = notOrderable(product) ?? (product.stock > 0 ? null : 'Out of stock');
  return (
    <Link
      ref={row}
      id={id}
      to={`/product/${product.id}`}
      role="option"
      aria-selected={selected}
      tabIndex={-1}
      draggable={false}
      className={`suggestion ${selected ? 'is-active' : ''}`}
      onClick={onOpen}
    >
      <span className="suggestion__image">
        {noImage ? <ImageOff size={18} aria-hidden="true" /> : <img {...fixedImg(product.image, 52)} alt="" onError={() => setNoImage(true)} />}
      </span>
      <span className="suggestion__text">
        <span className="suggestion__title">
          <Highlight text={product.title} search={search} />
        </span>
        <span className="suggestion__meta">
          <Highlight text={product.brand} search={search} />
          {product.categoryName && (
            <>
              {' · '}
              <Highlight text={product.categoryName} search={search} />
            </>
          )}
        </span>
      </span>
      <span className="suggestion__price">
        <strong>{formatPrice(product.price)}</strong>
        {product.oldPrice && (
          <small>
            <del>{formatPrice(product.oldPrice)}</del> <span className="suggestion__off">-{product.discount}%</span>
          </small>
        )}
        {unavailable && <small>{unavailable}</small>}
      </span>
    </Link>
  );
}
