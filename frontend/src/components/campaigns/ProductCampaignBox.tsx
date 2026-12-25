import { Zap } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { ProductCampaign } from '../../types/campaign.ts';
import CampaignCountdown from './CampaignCountdown.tsx';
import CampaignStockBar from './CampaignStockBar.tsx';

interface ProductCampaignBoxProps {
  campaign: ProductCampaign;
  /** The sale ended while the page was open: load the product again. */
  onEnd: () => void;
}

/** On the product page: the running sale, its countdown and what is left at its price. */
export default function ProductCampaignBox({ campaign, onEnd }: ProductCampaignBoxProps) {
  return (
    <section className={`pcamp ${campaign.soldOut ? 'is-out' : ''}`} aria-label="Flash sale">
      <div className="pcamp__head">
        <span className="pcamp__badge">
          <Zap size={14} fill="currentColor" aria-hidden="true" /> Flash Sale
        </span>
        <Link to={`/campaigns/${campaign.slug}`} className="pcamp__name">
          {campaign.name}
        </Link>
        {!campaign.soldOut && campaign.discount > 0 && <span className="pcamp__off">{campaign.discount}% OFF</span>}
      </div>
      <CampaignCountdown target={campaign.endsAt} label="Ends in" onEnd={onEnd} className="cd--compact" />
      <CampaignStockBar allocated={campaign.allocated} remaining={campaign.remaining} soldOut={campaign.soldOut} />
      {campaign.soldOut ? (
        <p className="pcamp__note">The sale stock is gone: this product is back at its regular price.</p>
      ) : (
        campaign.maxPerCustomer !== null && (
          <p className="pcamp__note">
            Limit {campaign.maxPerCustomer} per customer at the sale price.
          </p>
        )
      )}
    </section>
  );
}
