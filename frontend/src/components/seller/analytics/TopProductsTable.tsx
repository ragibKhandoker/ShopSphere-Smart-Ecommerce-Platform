import { PackageSearch, TriangleAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { TopProduct } from '../../../types/analytics.ts';
import { formatCount } from '../../../utils/dashboard.ts';
import { formatPrice } from '../../../utils/format.js';
import { formatPercent } from '../../../utils/sellerAnalytics.ts';

const LOW_STOCK = 5;

// The shop's best sellers of the period: only its own products, by what was paid for and kept.
export default function TopProductsTable({ products }: { products: TopProduct[] }) {
  if (!products.length) {
    return (
      <div className="sa-empty">
        <PackageSearch size={22} aria-hidden="true" />
        <strong>No products sold in this period</strong>
        <span>Your best sellers show here once their orders are paid.</span>
      </div>
    );
  }
  const top = Math.max(...products.map((p) => p.share), 1);
  return (
    <div className="dash-table-wrap sa-table-wrap">
      <table className="dash-table sa-products">
        <thead>
          <tr>
            <th scope="col">Product</th>
            <th scope="col">Units</th>
            <th scope="col">Sales</th>
            <th scope="col">Orders</th>
            <th scope="col">Stock</th>
            <th scope="col">Share of sales</th>
          </tr>
        </thead>
        <tbody>
          {products.map((p, i) => (
            <tr key={p.productId}>
              <th scope="row">
                <span className="sa-product">
                  <span className="sa-product__rank" aria-label={`Rank ${i + 1}`}>
                    {i + 1}
                  </span>
                  {p.image ? <img src={p.image} alt="" width={40} height={40} loading="lazy" /> : <span className="sa-product__ph" aria-hidden="true" />}
                  {p.stock !== null ? (
                    <Link to={`/seller/products/${p.productId}/edit`} title={p.title}>
                      {p.title}
                    </Link>
                  ) : (
                    <span title={p.title}>
                      {p.title} <small>(no longer listed)</small>
                    </span>
                  )}
                </span>
              </th>
              <td>{formatCount(p.unitsSold)}</td>
              <td>{formatPrice(p.revenue)}</td>
              <td>{formatCount(p.orders)}</td>
              <td>
                {p.stock === null ? (
                  '—'
                ) : p.stock <= LOW_STOCK ? (
                  <span className={`stock-chip ${p.stock === 0 ? 'stock-chip--out' : 'stock-chip--low'}`}>
                    <TriangleAlert size={13} aria-hidden="true" />
                    {p.stock === 0 ? 'Out of stock' : `${p.stock} left`}
                  </span>
                ) : (
                  formatCount(p.stock)
                )}
              </td>
              <td>
                <span className="sa-share">
                  <span className="sa-share__track" aria-hidden="true">
                    <span className="sa-share__bar" style={{ width: `${(p.share / top) * 100}%` }} />
                  </span>
                  <span>{formatPercent(p.share)}</span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
