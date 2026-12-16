import { CalendarClock, Tag, Zap } from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import CampaignCountdown from '../components/campaigns/CampaignCountdown.tsx';
import { TYPE_LABELS } from '../components/campaigns/campaignLabels.ts';
import useCampaignOverview from '../hooks/useCampaignOverview.ts';
import type { PublicCampaign } from '../types/campaign.ts';

function CampaignTile({ campaign, onEnd }: { campaign: PublicCampaign; onEnd: () => void }) {
  const live = campaign.status === 'active';
  return (
    <article className={`ctile ${live ? 'is-live' : ''}`}>
      <Link to={`/campaigns/${campaign.slug}`} className="ctile__banner" style={campaign.bannerImage ? { backgroundImage: `url("${campaign.bannerImage}")` } : undefined} aria-hidden="true" tabIndex={-1}>
        {campaign.maxDiscount > 0 && <span className="ctile__off">Up to {campaign.maxDiscount}% off</span>}
      </Link>
      <div className="ctile__body">
        <span className="ctile__type">
          {live ? <Zap size={13} fill="currentColor" aria-hidden="true" /> : <CalendarClock size={13} aria-hidden="true" />}
          {TYPE_LABELS[campaign.type]} · {live ? 'Live now' : 'Upcoming'}
        </span>
        <h3>
          <Link to={`/campaigns/${campaign.slug}`}>{campaign.name}</Link>
        </h3>
        {campaign.description && <p className="ctile__desc">{campaign.description}</p>}
        <CampaignCountdown target={live ? campaign.endAt : campaign.startAt} label={live ? 'Ends in' : 'Starts in'} onEnd={onEnd} className="cd--compact" />
        <div className="ctile__foot">
          <span>
            <Tag size={14} aria-hidden="true" /> {campaign.productCount} {campaign.productCount === 1 ? 'product' : 'products'}
          </span>
          <Link to={`/campaigns/${campaign.slug}`} className="btn btn--sm btn--primary">
            {live ? 'Shop the sale' : 'Preview products'}
          </Link>
        </div>
      </div>
    </article>
  );
}

// /campaigns: the sales running now and the ones coming up, each with its countdown.
export default function CampaignsPage() {
  const { data, error, reload } = useCampaignOverview();
  useEffect(() => {
    document.title = 'Flash Sales & Campaigns | ShopSphere';
  }, []);

  return (
    <div className="container campaigns-page">
      <header className="campaigns-page__head">
        <span className="campaigns-page__eyebrow">
          <Zap size={15} fill="currentColor" aria-hidden="true" /> Flash Sales & Campaigns
        </span>
        <h1>Deals that don’t wait</h1>
        <p>Limited-time prices on selected products. Sale prices apply only while a sale is live and its stock lasts.</p>
      </header>

      {error && !data ? (
        <div className="empty-state empty-state--error">
          <strong>Couldn’t load the sales</strong>
          <span>{error}</span>
          <button type="button" className="btn btn--ghost" onClick={reload}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <div className="ctile-grid" aria-busy="true" aria-label="Loading sales">
          {[0, 1, 2].map((i) => (
            <span key={i} className="skeleton ctile-skel" />
          ))}
        </div>
      ) : data.active.length + data.upcoming.length === 0 ? (
        <div className="empty-state campaigns-empty">
          <CalendarClock size={30} aria-hidden="true" />
          <strong>No sales right now</strong>
          <span>New flash sales are announced here. Meanwhile, today’s deals are in the shop.</span>
          <Link to="/shop?deal=sale" className="btn btn--primary">
            See today’s deals
          </Link>
        </div>
      ) : (
        <>
          {data.active.length > 0 && (
            <section className="campaigns-page__section" aria-labelledby="live-sales">
              <h2 id="live-sales">
                <span className="live-dot" aria-hidden="true" /> Live now
              </h2>
              <div className="ctile-grid">
                {data.active.map((c) => (
                  <CampaignTile key={c.id} campaign={c} onEnd={reload} />
                ))}
              </div>
            </section>
          )}
          {data.upcoming.length > 0 && (
            <section className="campaigns-page__section" aria-labelledby="upcoming-sales">
              <h2 id="upcoming-sales">Coming up</h2>
              <div className="ctile-grid">
                {data.upcoming.map((c) => (
                  <CampaignTile key={c.id} campaign={c} onEnd={reload} />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
