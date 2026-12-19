import { PackageX, TriangleAlert } from 'lucide-react';
import type { InventoryAlertType } from '../../../types/inventoryAlert.ts';

/** Low Stock in amber, Sold Out in red; an icon and words as well as the colour. */
export default function AlertTypeChip({ type }: { type: InventoryAlertType }) {
  return type === 'sold_out' ? (
    <span className="stock-chip stock-chip--out">
      <PackageX size={13} aria-hidden="true" /> Sold Out
    </span>
  ) : (
    <span className="stock-chip stock-chip--low">
      <TriangleAlert size={13} aria-hidden="true" /> Low Stock
    </span>
  );
}
