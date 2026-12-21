import type { BusyHours, CategoryAnalytics, CustomerGrowth, LocationAnalytics } from '@shopsphere/shared';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { toCsv } from '../../utils/csv.ts';

// CSV downloads of Advanced Store Analytics (docs/SELLER_ANALYTICS.md). Aggregates only: no customer name, address,
// phone or email, and repeat customers by their shop-only label.

const SLOT_LABEL = (h: number) => {
  const f = (x: number) => `${x % 12 || 12} ${x < 12 ? 'AM' : 'PM'}`;
  return `${f(h)} – ${f((h + 3) % 24)}`;
};

export const categoriesCsv = (a: Pick<BeforeJson<CategoryAnalytics>, 'categories'>) =>
  toCsv(
    [
      { key: 'category', label: 'Category' },
      { key: 'path', label: 'Category path' },
      { key: 'products', label: 'Products' },
      { key: 'productsSold', label: 'Products sold' },
      { key: 'unitsSold', label: 'Units sold' },
      { key: 'orders', label: 'Orders' },
      { key: 'revenue', label: 'Sales (BDT, before coupons)' },
      { key: 'share', label: 'Share of sales (%)' },
      { key: 'average', label: 'Average sales per product (BDT)' },
    ],
    a.categories.map((c) => ({
      category: c.name,
      path: c.path.join(' > '),
      products: c.products,
      productsSold: c.productsSold,
      unitsSold: c.unitsSold,
      orders: c.orders,
      revenue: c.revenue,
      share: c.share,
      average: c.averagePerProduct,
    })),
  );

export const busyHoursCsv = (a: Omit<BeforeJson<BusyHours>, 'period'>) =>
  toCsv(
    [
      { key: 'day', label: 'Day' },
      { key: 'time', label: `Time (${a.timezone})` },
      { key: 'orders', label: 'Orders' },
      { key: 'sales', label: 'Paid sales (BDT)' },
    ],
    a.days.flatMap((day, d) => a.slots.map((h, s) => ({ day, time: SLOT_LABEL(h), orders: a.cells[d][s].orders, sales: a.cells[d][s].sales }))),
  );

export const locationsCsv = (a: Omit<BeforeJson<LocationAnalytics>, 'period'>) =>
  toCsv(
    [
      { key: 'location', label: 'Location' },
      { key: 'division', label: 'Division' },
      { key: 'district', label: 'District' },
      { key: 'country', label: 'Country' },
      { key: 'orders', label: 'Orders' },
      { key: 'customers', label: 'Unique customers' },
      { key: 'revenue', label: 'Sales (BDT)' },
      { key: 'share', label: 'Share of sales (%)' },
    ],
    a.rows.map((r) => ({ location: r.label, division: r.division, district: r.district, country: r.country, orders: r.orders, customers: r.customers, revenue: r.revenue, share: r.share })),
  );

export const customersCsv = (a: Omit<BeforeJson<CustomerGrowth>, 'period'>) =>
  toCsv(
    [
      { key: 'start', label: 'From' },
      { key: 'end', label: 'Until' },
      { key: 'newCustomers', label: 'New customers' },
      { key: 'returningCustomers', label: 'Returning customers' },
      { key: 'totalCustomers', label: 'Customers so far' },
    ],
    a.points.map((p) => ({ start: new Date(p.start), end: new Date(p.end), newCustomers: p.newCustomers, returningCustomers: p.returningCustomers, totalCustomers: p.totalCustomers })),
  ) +
  toCsv(
    [
      { key: 'metric', label: 'Summary' },
      { key: 'value', label: 'Value' },
    ],
    Object.entries(a.summary).map(([metric, value]) => ({ metric, value: value ?? '' })),
  ).replace(/^\uFEFF/, '\r\n');
