import { AlertTriangle, ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import useNow from '../../hooks/useNow.ts';
import type { Shelf } from '../../types/homepage.ts';
import { dealEnd, runningDeals, type ShelfConfig } from '../../utils/homepage.ts';
import ProductCard from '../product/ProductCard.tsx';
import DealCountdown from './DealCountdown.tsx';
import ProductCarousel from './ProductCarousel.tsx';
import ShelfEmptyState from './ShelfEmptyState.tsx';
import ShelfSkeleton from './ShelfSkeleton.tsx';

interface ProductShelfProps {
  config: ShelfConfig;
  /** Null while loading. */
  shelf: Shelf | null;
  loading: boolean;
  /** The whole request failed. */
  error?: string;
  clockOffset: number;
  onRetry: () => void;
}

/** Flash deals tick every second, so they get the clock; the other shelves don't re-render. */
function FlashCards({ config, shelf, clockOffset }: { config: ShelfConfig; shelf: Shelf; clockOffset: number }) {
  const serverNow = useNow() + clockOffset;
  const live = runningDeals(shelf.products, serverNow);
  const nextEnd = Math.min(...live.map(dealEnd).filter((end): end is number => end !== null));

  if (!live.length) return <Empty config={config} />;
  return (
    <>
      {Number.isFinite(nextEnd) && (
        <div className="shelf__timer">
          <DealCountdown variant="header" endsAt={nextEnd} serverNow={serverNow} />
        </div>
      )}
      <ProductCarousel label={config.title}>
        {live.map((product, i) => {
          const end = dealEnd(product);
          return (
            <ProductCard
              key={product.id}
              product={product}
              showStock
              badge={config.badge?.(product, i, shelf)}
              extra={end !== null ? <DealCountdown endsAt={end} serverNow={serverNow} /> : null}
            />
          );
        })}
      </ProductCarousel>
    </>
  );
}

function Empty({ config }: { config: ShelfConfig }) {
  const link = config.key === 'flashDeals' ? { to: '/shop?deal=sale', label: 'See all offers' } : { to: '/shop', label: 'Browse the shop' };
  return <ShelfEmptyState icon={config.icon} title={config.empty.title} text={config.empty.text} link={link} />;
}

/** One homepage shelf: title, subtitle, View All, and its products in a carousel. */
export default function ProductShelf({ config, shelf, loading, error, clockOffset, onRetry }: ProductShelfProps) {
  const Icon = config.icon;
  const failed = Boolean(error) || shelf?.failed;
  const hasProducts = Boolean(shelf?.products.length);
  const headingId = `shelf-${config.slug}`;

  let body;
  if (loading) body = <ShelfSkeleton />;
  else if (failed || !shelf) {
    body = (
      <ShelfEmptyState
        icon={AlertTriangle}
        title={error ? 'Couldn’t load today’s products' : `Couldn’t load ${config.title}`}
        text={error ? `${error} Deals, new arrivals and picks for you will show here.` : 'Something went wrong on our side. Please try again.'}
        onRetry={onRetry}
      />
    );
  } else if (!hasProducts) body = <Empty config={config} />;
  else if (config.key === 'flashDeals') body = <FlashCards config={config} shelf={shelf} clockOffset={clockOffset} />;
  else {
    body = (
      <ProductCarousel label={config.title}>
        {shelf.products.map((product, i) => (
          <ProductCard key={product.id} product={product} badge={config.badge ? config.badge(product, i, shelf) : null} />
        ))}
      </ProductCarousel>
    );
  }

  return (
    <section className={`section container shelf shelf--${config.slug}`} aria-labelledby={headingId}>
      <div className="shelf__panel">
        <header className="shelf__head">
          <div className="shelf__titles">
            <span className="section-title__eyebrow">
              <Icon size={14} aria-hidden="true" /> {config.eyebrow}
            </span>
            <h2 id={headingId} className="section-title__heading">
              {config.title}
            </h2>
            <p className="shelf__subtitle">{config.subtitle(shelf ?? undefined)}</p>
          </div>
          {hasProducts && !failed && (
            <Link to={config.viewAll} className="section-title__link shelf__all">
              View all{shelf && shelf.total > shelf.products.length ? ` (${shelf.total.toLocaleString('en-IN')})` : ''} <ArrowRight size={15} />
            </Link>
          )}
        </header>
        {body}
      </div>
    </section>
  );
}
