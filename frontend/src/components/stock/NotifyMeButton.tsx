import { BellRing, Check, ShoppingBag } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useStockNotify, type NotifyProduct } from '../../context/StockNotifyContext.tsx';

interface NotifyMeButtonProps {
  product: NotifyProduct;
  className?: string;
  iconSize?: number;
  /** "Notify Me" where there isn't room for more, the whole label elsewhere. Screen readers always get the whole one. */
  compact?: boolean;
}

/** Takes the place of "Add to cart" on a sold-out product. */
export default function NotifyMeButton({ product, className = '', iconSize = 18, compact = false }: NotifyMeButtonProps) {
  const { open, isWaiting, isBack, ensureLoaded } = useStockNotify();
  const waiting = isWaiting(product.id);

  useEffect(() => {
    ensureLoaded();
  }, [ensureLoaded]);

  // It came back while this card was open.
  if (isBack(product.id)) {
    return (
      <Link to={`/product/${product.id}`} className={`notify-btn ${className}`}>
        <ShoppingBag size={iconSize} aria-hidden="true" /> <span>Shop now</span>
      </Link>
    );
  }

  return (
    <button
      type="button"
      className={`notify-btn ${waiting ? 'is-waiting' : ''} ${className}`}
      onClick={() => open({ id: product.id, title: product.title, brand: product.brand, image: product.image })}
      disabled={waiting}
      aria-label={waiting ? `You’re on the list for ${product.title}` : `Notify me when ${product.title} is available`}
    >
      {waiting ? <Check size={iconSize} aria-hidden="true" /> : <BellRing size={iconSize} aria-hidden="true" />}
      <span>
        {waiting ? (
          'You’re on the list'
        ) : (
          <>
            Notify Me<span className={compact ? 'notify-btn__rest' : ''}> When Available</span>
          </>
        )}
      </span>
    </button>
  );
}
