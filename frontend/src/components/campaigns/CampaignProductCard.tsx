import { Check, Clock3, ShoppingBag, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useShop } from '../../context/ShopContext.tsx';
import type { CampaignProductView } from '../../types/campaign.ts';
import { notOrderable } from '../../utils/availability.ts';
import { formatPrice } from '../../utils/format.js';
import { fluidImg } from '../../utils/image.js';
import { productPath } from '../../utils/productShare.ts';
import NotifyMeButton from '../stock/NotifyMeButton.tsx';
import CampaignStockBar from './CampaignStockBar.tsx';

const SIZES = '(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 260px';

interface CampaignProductCardProps {
  item: CampaignProductView;
  /** Upcoming: the sale price is a preview; buying now costs the regular price. */
  upcoming: boolean;
}

/** A product of a campaign: sale price, regular price, discount and the sale stock. */
export default function CampaignProductCard({ item, upcoming }: CampaignProductCardProps) {
  const { addToCart } = useShop();
  const [added, setAdded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const { product } = item;
  const blocked = notOrderable(product);
  const outOfStock = product.stock <= 0;
  const saleOver = item.soldOut && !outOfStock;
  const url = productPath(product);

  const onAdd = () => {
    if (!addToCart(product)) return;
    setAdded(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setAdded(false), 1600);
  };

  return (
    <article className={`cpc ${item.soldOut ? 'is-out' : ''}`}>
      <Link to={url} className="cpc__media" tabIndex={-1} aria-hidden="true">
        <img {...fluidImg(product.image, [200, 300, 400, 600], SIZES)} alt="" loading="lazy" decoding="async" />
        {item.discount > 0 && <span className="cpc__off">-{item.discount}%</span>}
        {item.soldOut && <span className="cpc__sold">Sold out</span>}
      </Link>
      <div className="cpc__body">
        <span className="cpc__brand">{product.brand}</span>
        <h3 className="cpc__title" title={product.title}>
          <Link to={url}>{product.title}</Link>
        </h3>
        <div className="cpc__price">
          <strong className={saleOver ? 'is-struck' : ''}>{formatPrice(item.campaignPrice)}</strong>
          <del>{formatPrice(item.regularPrice)}</del>
        </div>
        {upcoming ? (
          <p className="cpc__hint">
            <Clock3 size={13} aria-hidden="true" /> Sale price when the sale starts
          </p>
        ) : saleOver ? (
          <p className="cpc__hint">Now {formatPrice(item.regularPrice)}: the sale stock is gone</p>
        ) : (
          item.maxPerCustomer !== null && <p className="cpc__hint">Limit {item.maxPerCustomer} per customer</p>
        )}
        <CampaignStockBar allocated={item.allocated} remaining={item.remaining} soldOut={item.soldOut} />
        {outOfStock && !blocked ? (
          <NotifyMeButton product={product} className="btn btn--sm btn--primary cpc__add" iconSize={15} compact />
        ) : (
          <button
            type="button"
            className={`btn btn--sm ${upcoming ? 'btn--ghost' : 'btn--primary'} cpc__add ${added ? 'is-added' : ''}`}
            onClick={onAdd}
            disabled={blocked !== null}
          >
            {added ? <Check size={15} /> : upcoming ? <ShoppingBag size={15} /> : <Zap size={15} />}
            <span>{blocked ?? (added ? 'Added' : upcoming ? `Buy now at ${formatPrice(item.regularPrice)}` : saleOver ? 'Add at regular price' : 'Add to cart')}</span>
          </button>
        )}
      </div>
    </article>
  );
}
