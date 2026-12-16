import type { CampaignStatus, CampaignType } from '../../types/campaign.ts';

export const TYPE_LABELS: Record<CampaignType, string> = {
  flash_sale: 'Flash Sale',
  seasonal: 'Seasonal Sale',
  festival: 'Festival Campaign',
  special: 'Special Promotion',
  clearance: 'Clearance Sale',
  custom: 'Custom Campaign',
};

export const STATUS_LABELS: Record<CampaignStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  active: 'Active',
  paused: 'Paused',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

/** "12 left at this price" / "Flash price sold out". */
export const stockLine = (remaining: number | null, soldOut: boolean) =>
  soldOut ? 'Sold out at the sale price' : remaining !== null ? `${remaining.toLocaleString('en-IN')} left at this price` : '';
