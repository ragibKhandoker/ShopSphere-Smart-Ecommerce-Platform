import { Archive, EyeOff, FileEdit, Star } from 'lucide-react';
import type { ProductAvailability, ProductStatus, ProductVisibility, StockStatus } from '../../../types/adminProduct.ts';

export const STATUS_LABELS: Record<ProductStatus, string> = { active: 'Active', draft: 'Draft', archived: 'Archived' };
export const AVAILABILITY_LABELS: Record<ProductAvailability, string> = {
  available: 'Available to order',
  coming_soon: 'Coming soon',
  discontinued: 'Discontinued',
};

export const stockStatusOf = (stock: number, threshold: number): StockStatus =>
  !(stock > 0) ? 'out_of_stock' : stock <= threshold ? 'low_stock' : 'in_stock';

/** Stock level, judged by the product's own low stock alert. */
export function StockBadge({ stock, threshold }: { stock: number; threshold: number }) {
  const status = stockStatusOf(stock, threshold);
  if (status === 'out_of_stock') return <span className="stock-chip stock-chip--out">Out of stock</span>;
  if (status === 'low_stock') return <span className="stock-chip stock-chip--low">Low · {stock} left</span>;
  return <span className="stock-chip stock-chip--ok">{stock} in stock</span>;
}

/** Active / Draft / Archived, plus Unlisted and Featured when they apply. */
export function StatusBadges({
  status,
  visibility,
  featured,
}: {
  status: ProductStatus;
  visibility?: ProductVisibility;
  featured?: boolean;
}) {
  return (
    <span className="status-chips">
      <span className={`status-chip status-chip--${status}`}>
        {status === 'active' && <span className="status-chip__dot" aria-hidden="true" />}
        {status === 'draft' && <FileEdit size={12} aria-hidden="true" />}
        {status === 'archived' && <Archive size={12} aria-hidden="true" />}
        {STATUS_LABELS[status]}
      </span>
      {visibility === 'unlisted' && (
        <span className="status-chip status-chip--muted" title="Only reachable by its link">
          <EyeOff size={12} aria-hidden="true" /> Unlisted
        </span>
      )}
      {featured && (
        <span className="status-chip status-chip--featured">
          <Star size={12} aria-hidden="true" /> Featured
        </span>
      )}
    </span>
  );
}
