interface CampaignStockBarProps {
  allocated: number | null;
  remaining: number | null;
  soldOut: boolean;
}

/** How much of the campaign stock has gone. Nothing without a separate campaign stock. */
export default function CampaignStockBar({ allocated, remaining, soldOut }: CampaignStockBarProps) {
  if (allocated === null || remaining === null) return null;
  const sold = Math.max(0, allocated - remaining);
  const pct = allocated > 0 ? Math.min(100, Math.round((sold / allocated) * 100)) : 100;
  const low = !soldOut && remaining <= Math.max(3, Math.ceil(allocated * 0.2));
  return (
    <div className={`cstock ${soldOut ? 'is-out' : low ? 'is-low' : ''}`}>
      <div className="cstock__text">
        <span>
          <strong>{pct}%</strong> claimed
        </span>
        <span>{soldOut ? 'Sold out' : `${remaining.toLocaleString('en-IN')} left`}</span>
      </div>
      <div className="cstock__bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${pct}% of the sale stock claimed`}>
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
