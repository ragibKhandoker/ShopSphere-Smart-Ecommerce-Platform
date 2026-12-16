import { ArrowRight, CalendarClock, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { campaignApi } from '../../api/campaignApi.ts';
import useCampaignOverview from '../../hooks/useCampaignOverview.ts';
import type { CampaignProductView } from '../../types/campaign.ts';
import CampaignCountdown from './CampaignCountdown.tsx';
import CampaignProductCard from './CampaignProductCard.tsx';

const SHOWN = 6;

/**
 * The homepage's sale section: the running campaign that ends soonest, or else the next one to start, with
 * its countdown and first products. Nothing at all when no campaign is running or coming.
 */
export default function HomeCampaignSection() {
  const { data, reload } = useCampaignOverview();
  const featured = data?.active[0] ?? data?.upcoming[0] ?? null;
  const [products, setProducts] = useState<CampaignProductView[] | null>(null);
  const others = data ? data.active.length + data.upcoming.length - 1 : 0;

  const key = featured ? `${featured.slug}:${featured.status}` : '';
  useEffect(() => {
    if (!featured) return;
    let gone = false;
    setProducts(null);
    campaignApi
      .products(featured.slug, { limit: SHOWN })
      .then((res) => !gone && setProducts(res.products))
      .catch(() => !gone && setProducts([]));
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!featured) return null;
  const live = featured.status === 'active';

  return (
    <section className="container hcamp" aria-labelledby="hcamp-title">
      <div className={`hcamp__hero ${featured.bannerImage ? 'has-banner' : ''}`} style={featured.bannerImage ? { backgroundImage: `url("${featured.bannerImage}")` } : undefined}>
        <div className="hcamp__intro">
          <span className={`hcamp__eyebrow ${live ? 'is-live' : ''}`}>
            {live ? <Zap size={14} fill="currentColor" aria-hidden="true" /> : <CalendarClock size={14} aria-hidden="true" />}
            {live ? 'Flash Deals · Live now' : 'Flash Deals · Coming soon'}
          </span>
          <h2 id="hcamp-title">{featured.name}</h2>
          {featured.maxDiscount > 0 && <p className="hcamp__deal">Up to {featured.maxDiscount}% off {featured.productCount} products</p>}
        </div>
        <div className="hcamp__timer">
          <CampaignCountdown target={live ? featured.endAt : featured.startAt} label={live ? 'Flash sale ends in' : 'Flash sale starts in'} onEnd={reload} />
          <div className="hcamp__links">
            <Link to={`/campaigns/${featured.slug}`} className="btn btn--accent btn--sm">
              View all <ArrowRight size={15} aria-hidden="true" />
            </Link>
            {others > 0 && (
              <Link to="/campaigns" className="hcamp__more">
                {others} more {others === 1 ? 'sale' : 'sales'}
              </Link>
            )}
          </div>
        </div>
      </div>

      <div className="hcamp__grid">
        {products === null
          ? Array.from({ length: SHOWN }, (_, i) => <span key={i} className="skeleton hcamp__skel" />)
          : products.map((item) => <CampaignProductCard key={item.product.id} item={item} upcoming={!live} />)}
      </div>
    </section>
  );
}
