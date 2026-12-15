import { Package } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ChatProduct } from '../../types/chat.ts';
import { assetUrl } from '../../utils/assetUrl.ts';
import { formatPrice } from '../../utils/format.js';

/** The product a conversation or a message is about, as it is now. */
export default function ChatProductCard({ product, label, compact = false }: { product: ChatProduct; label?: string; compact?: boolean }) {
  const body = (
    <>
      <span className="chat-product__img">
        {product.image ? <img src={assetUrl(product.image)} alt="" loading="lazy" /> : <Package size={18} aria-hidden="true" />}
      </span>
      <span className="chat-product__text">
        {label && <small>{label}</small>}
        <strong>{product.title}</strong>
        <span>{product.available ? formatPrice(product.price) : 'No longer available'}</span>
      </span>
    </>
  );
  const className = `chat-product${compact ? ' chat-product--compact' : ''}`;
  return product.available ? (
    <Link to={`/product/${product.id}`} className={className}>
      {body}
    </Link>
  ) : (
    <span className={`${className} is-gone`}>{body}</span>
  );
}
