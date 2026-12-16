import type { CampaignStatus } from '../../types/campaign.ts';
import { STATUS_LABELS } from './campaignLabels.ts';

export default function CampaignStatusBadge({ status }: { status: CampaignStatus }) {
  return <span className={`cbadge cbadge--${status}`}>{status === 'active' && <span className="live-dot" aria-hidden="true" />}{STATUS_LABELS[status]}</span>;
}
