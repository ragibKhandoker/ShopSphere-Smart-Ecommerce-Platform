// Advanced Store Analytics page helpers (docs/SELLER_ANALYTICS.md): time slots, heat levels and category colours.
import type { CategoryPerformance } from '../types/analytics.ts';

const clock = (h: number) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
/** "6 PM – 9 PM" for the slot that starts at 18:00. */
export const slotLabel = (start: number) => `${clock(start)} – ${clock((start + 3) % 24)}`;
/** Axis label: "12 AM", "3 AM", … */
export const slotTick = (start: number) => clock(start);

export type HeatLevel = 0 | 1 | 2 | 3 | 4;
export const HEAT_LABELS = ['No orders', 'Low', 'Medium', 'High', 'Peak'] as const;
/** None, then quarters of the busiest cell: low, medium, high, peak. */
export const heatLevel = (orders: number, max: number): HeatLevel => {
  if (!orders || !max) return 0;
  const r = orders / max;
  return r <= 0.25 ? 1 : r <= 0.5 ? 2 : r <= 0.75 ? 3 : 4;
};

/** Eight categorical colours (validated for colour-blind separation), then "Other". */
export const CATEGORY_SLOTS = 8;
/**
 * A category keeps its colour whatever the sort or period: slots go by category id, in a fixed order over the shop's
 * categories. Beyond eight, the rest share the "Other" grey.
 */
export const categoryColours = (categories: Pick<CategoryPerformance, 'categoryId'>[]) => {
  const ids = [...new Set(categories.map((c) => c.categoryId ?? 'none'))].sort();
  return new Map(ids.map((id, i) => [id, i < CATEGORY_SLOTS ? `var(--cat-${i + 1})` : 'var(--cat-other)']));
};
