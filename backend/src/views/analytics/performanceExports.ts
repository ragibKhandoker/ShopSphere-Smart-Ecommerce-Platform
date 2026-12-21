import type { CancellationAnalytics, ProductRanking, PromotionAnalytics, ReturnAnalytics } from '@shopsphere/shared';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { toCsv } from '../../utils/csv.ts';

// CSV downloads of Seller Performance Analytics (docs/SELLER_PERFORMANCE_ANALYTICS.md). The shop's own figures only:
// products, reasons, statuses and promotions; never a customer, address or account.

/** Several tables in one file, a blank line between them (one byte order mark, at the start). */
const tables = (...csv: string[]) => csv.map((c, i) => (i ? c.replace(/^\uFEFF/, '') : c)).join('\r\n');

const productColumns = [
  { key: 'rank', label: 'Rank' },
  { key: 'product', label: 'Product' },
  { key: 'category', label: 'Category' },
  { key: 'unitsSold', label: 'Units sold (kept)' },
  { key: 'returnedUnits', label: 'Units returned' },
  { key: 'orders', label: 'Orders' },
  { key: 'revenue', label: 'Sales (BDT, before coupons)' },
  { key: 'share', label: 'Share of sales (%)' },
  { key: 'averagePrice', label: 'Average selling price (BDT)' },
  { key: 'returnRate', label: 'Return rate (%)' },
  { key: 'unitsGrowth', label: 'Units growth (%)' },
  { key: 'revenueGrowth', label: 'Sales growth (%)' },
  { key: 'stock', label: 'Stock now' },
  { key: 'rating', label: 'Rating' },
] as const;

export const productsCsv = (a: Pick<BeforeJson<ProductRanking<string>>, 'products'>) =>
  toCsv(
    [...productColumns],
    a.products.map((p, i) => ({
      rank: i + 1,
      product: p.title,
      category: p.category ?? '',
      unitsSold: p.unitsSold,
      returnedUnits: p.returnedUnits,
      orders: p.orders,
      revenue: p.revenue,
      share: p.share,
      averagePrice: p.averagePrice,
      returnRate: p.returnRate,
      unitsGrowth: p.unitsGrowth,
      revenueGrowth: p.revenueGrowth,
      stock: p.stock,
      rating: p.rating,
    })),
  );

const breakdownColumns = (what: string) => [
  { key: 'group', label: what },
  { key: 'count', label: 'Count' },
  { key: 'units', label: 'Units' },
  { key: 'value', label: 'Value (BDT)' },
] as const;
const breakdownRows = (rows: { label: string; count: number; units: number; value: number }[]) => rows.map((r) => ({ group: r.label, count: r.count, units: r.units, value: r.value }));

export const cancellationsCsv = (a: BeforeJson<CancellationAnalytics>) =>
  tables(
    toCsv(
      [
        { key: 'figure', label: 'Figure' },
        { key: 'value', label: 'Value' },
      ],
      [
        { figure: 'Orders placed', value: a.current.orders },
        { figure: 'Cancelled orders', value: a.current.cancelledOrders },
        { figure: 'Partly cancelled orders', value: a.current.partlyCancelledOrders },
        { figure: 'Cancellation rate (%)', value: a.current.rate },
        { figure: 'Cancellations', value: a.cancellations },
        { figure: 'Cancelled units', value: a.cancelledUnits },
        { figure: 'Value cancelled before payment (BDT)', value: a.impact.beforePayment },
        { figure: 'Value refunded (BDT)', value: a.impact.refunded },
      ],
    ),
    toCsv([...breakdownColumns('Initiated by')], breakdownRows(a.byInitiator)),
    toCsv([...breakdownColumns('Reason')], breakdownRows(a.byReason)),
    toCsv([...breakdownColumns('Status when cancelled')], breakdownRows(a.byStatus)),
    toCsv(
      [
        { key: 'product', label: 'Product' },
        { key: 'category', label: 'Category' },
        { key: 'ordered', label: 'Units ordered' },
        { key: 'cancelled', label: 'Units cancelled' },
        { key: 'rate', label: 'Cancelled (%)' },
        { key: 'value', label: 'Value (BDT)' },
      ],
      a.products.map((p) => ({ product: p.title, category: p.category ?? '', ordered: p.orderedUnits, cancelled: p.cancelledUnits, rate: p.rate, value: p.value })),
    ),
    toCsv(
      [
        { key: 'from', label: 'From' },
        { key: 'to', label: 'To (excluded)' },
        { key: 'orders', label: 'Orders' },
        { key: 'cancelled', label: 'Cancelled orders' },
        { key: 'rate', label: 'Rate (%)' },
      ],
      a.trend.map((t) => ({ from: new Date(t.start).toISOString(), to: new Date(t.end).toISOString(), orders: t.orders, cancelled: t.cancelledOrders, rate: t.rate })),
    ),
  );

export const returnsCsv = (a: BeforeJson<ReturnAnalytics>) =>
  tables(
    toCsv(
      [
        { key: 'figure', label: 'Figure' },
        { key: 'value', label: 'Value' },
      ],
      [
        { figure: 'Units sold', value: a.current.soldUnits },
        { figure: 'Units returned (completed returns)', value: a.current.returnedUnits },
        { figure: 'Return rate, units (%)', value: a.current.rate },
        { figure: 'Orders', value: a.current.orders },
        { figure: 'Orders with a return', value: a.current.ordersWithReturns },
        { figure: 'Order return rate (%)', value: a.current.orderRate },
        { figure: 'Return requests', value: a.requests.total },
        { figure: 'Waiting for an answer', value: a.requests.requested },
        { figure: 'Approved', value: a.requests.approved },
        { figure: 'Rejected', value: a.requests.rejected },
        { figure: 'Completed', value: a.requests.completed },
        { figure: 'Refunded for returns (BDT)', value: a.refunds.returns },
        { figure: 'Refunded without a return (BDT)', value: a.refunds.withoutReturn },
      ],
    ),
    toCsv([...breakdownColumns('Reason')], breakdownRows(a.byReason)),
    toCsv([...breakdownColumns('Status')], breakdownRows(a.byStatus)),
    toCsv(
      [
        { key: 'product', label: 'Product' },
        { key: 'category', label: 'Category' },
        { key: 'sold', label: 'Units sold' },
        { key: 'returned', label: 'Units returned' },
        { key: 'rate', label: 'Return rate (%)' },
      ],
      a.products.map((p) => ({ product: p.title, category: p.category ?? '', sold: p.soldUnits, returned: p.returnedUnits, rate: p.rate })),
    ),
  );

export const promotionsCsv = (a: BeforeJson<PromotionAnalytics>) =>
  tables(
    toCsv(
      [
        { key: 'side', label: 'Orders' },
        { key: 'orders', label: 'Count' },
        { key: 'revenue', label: 'Sales (BDT)' },
        { key: 'units', label: 'Units' },
        { key: 'discount', label: 'Discount (BDT)' },
        { key: 'aov', label: 'Average order value (BDT)' },
      ],
      [
        { side: 'With a promotion', orders: a.promo.orders, revenue: a.promo.revenue, units: a.promo.units, discount: a.promo.discount, aov: a.promo.averageOrderValue },
        { side: 'Without', orders: a.other.orders, revenue: a.other.revenue, units: a.other.units, discount: a.other.discount, aov: a.other.averageOrderValue },
      ],
    ),
    toCsv(
      [
        { key: 'name', label: 'Promotion' },
        { key: 'kind', label: 'Kind' },
        { key: 'type', label: 'Type' },
        { key: 'status', label: 'Status' },
        { key: 'orders', label: 'Orders' },
        { key: 'units', label: 'Units' },
        { key: 'sales', label: 'Sales (BDT)' },
        { key: 'discount', label: 'Discount (BDT)' },
        { key: 'aov', label: 'Average order value (BDT)' },
        { key: 'share', label: 'Share of sales (%)' },
      ],
      a.promotions.map((p) => ({ name: p.name, kind: p.kind, type: p.category ? `${p.category} · ${p.type}` : p.type, status: p.status, orders: p.orders, units: p.units, sales: p.sales, discount: p.discount, aov: p.averageOrderValue, share: p.share })),
    ),
  );
