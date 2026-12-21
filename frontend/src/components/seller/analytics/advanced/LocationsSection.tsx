import { ChevronLeft, ChevronRight, MapPin, X } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { sellerAnalyticsApi, type LocationFilters } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsQuery, LocationAnalytics, LocationLevel, LocationSort } from '../../../../types/analytics.ts';
import { formatCount } from '../../../../utils/dashboard.ts';
import { formatPrice } from '../../../../utils/format.js';
import { formatPercent } from '../../../../utils/sellerAnalytics.ts';
import { Figure } from '../../../admin/ChartCard.tsx';
import MetricHelp from '../MetricHelp.tsx';
import { SectionBody, useSection } from '../Section.tsx';
import ExportButton from './ExportButton.tsx';

const LocationMap = lazy(() => import('./LocationMap.tsx'));

const LEVELS: { value: LocationLevel; label: string }[] = [
  { value: 'division', label: 'Division' },
  { value: 'district', label: 'District' },
  { value: 'city', label: 'City / area' },
];
const SORTS: { value: LocationSort; label: string }[] = [
  { value: 'orders', label: 'Most orders' },
  { value: 'revenue', label: 'Highest revenue' },
  { value: 'customers', label: 'Most customers' },
];

// Section 3: where the shop's paid orders go, from the delivery address, at division / district / city level only.
export default function LocationsSection({ query, queryKey }: { query: AnalyticsQuery; queryKey: string }) {
  const [f, setF] = useState<LocationFilters>({ groupBy: 'district', sort: 'orders', page: 1 });
  const set = (patch: Partial<LocationFilters>) => setF((old) => ({ ...old, page: 1, ...patch }));
  const section = useSection<LocationAnalytics>(
    () => sellerAnalyticsApi.locations(query, f).then((r) => r.analytics),
    `${queryKey}|${f.groupBy}|${f.sort}|${f.division ?? ''}|${f.district ?? ''}|${f.city ?? ''}|${f.page}`,
  );
  const d = section.data;
  const filtered = Boolean(f.division || f.district || f.city);

  return (
    <section id="locations" className={`dash-card aa-section ${section.loading && d ? 'is-busy' : ''}`} aria-labelledby="aa-loc-title" aria-busy={section.loading}>
      <header className="dash-card__head">
        <div>
          <h3 id="aa-loc-title">
            <MapPin size={18} aria-hidden="true" /> Order locations
          </h3>
          <p>Where your paid orders are delivered, by division, district and city. No street address, name or phone is ever shown.</p>
        </div>
        <ExportButton query={query} section="locations" extra={{ groupBy: f.groupBy, sort: f.sort, division: f.division, district: f.district, city: f.city }} label="order locations" />
      </header>

      <div className="aa-controls">
        <label className="aa-select">
          <span>Division</span>
          <select value={f.division ?? ''} onChange={(e) => set({ division: e.target.value || undefined, district: undefined, city: undefined })}>
            <option value="">All divisions</option>
            {d?.options.divisions.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
        <label className="aa-select">
          <span>District</span>
          <select value={f.district ?? ''} onChange={(e) => set({ district: e.target.value || undefined, city: undefined })}>
            <option value="">All districts</option>
            {d?.options.districts.map((x) => (
              <option key={x.name} value={x.name}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <label className="aa-select">
          <span>City / area</span>
          <select value={f.city ?? ''} onChange={(e) => set({ city: e.target.value || undefined })}>
            <option value="">All cities</option>
            {d?.options.cities.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </select>
        </label>
        {filtered && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => set({ division: undefined, district: undefined, city: undefined })}>
            <X size={14} aria-hidden="true" /> Clear
          </button>
        )}
      </div>

      <SectionBody section={section}>
        {(l) =>
          !l.summary.orders && !filtered ? (
            <div className="sa-empty">
              <MapPin size={22} aria-hidden="true" />
              <strong>No paid orders in this period</strong>
              <span>Locations show once orders of your products are paid.</span>
            </div>
          ) : (
            <>
              <div className="dash-card__figures aa-figures">
                <Figure label="Orders" value={formatCount(l.summary.orders)} />
                <Figure label="Sales" value={formatPrice(l.summary.revenue)} />
                <Figure label="Unique customers" value={formatCount(l.summary.customers)} />
                <Figure label="Most active district" value={l.summary.mostActiveDistrict ?? '—'} />
                <Figure label="Most active city" value={l.summary.mostActiveCity ?? '—'} />
              </div>
              <Suspense fallback={<span className="skeleton aa-map" aria-hidden="true" />}>
                <LocationMap points={l.points} selected={f.district ?? null} onSelect={(district) => set({ district, city: undefined })} />
              </Suspense>
              {l.summary.unmappedOrders > 0 && (
                <p className="aa-foot">
                  {formatCount(l.summary.unmappedOrders)} order{l.summary.unmappedOrders === 1 ? '' : 's'} named no Bangladesh district we recognise (or are abroad): they are in the table, not on the map.
                </p>
              )}

              <div className="aa-controls aa-controls--table">
                <div className="dash-view-toggle sa-sort" role="radiogroup" aria-label="Group locations by">
                  {LEVELS.map((x) => (
                    <button key={x.value} type="button" role="radio" aria-checked={f.groupBy === x.value} onClick={() => set({ groupBy: x.value })}>
                      {x.label}
                    </button>
                  ))}
                </div>
                <label className="aa-select">
                  <span>Sort by</span>
                  <select value={f.sort} onChange={(e) => set({ sort: e.target.value as LocationSort })}>
                    {SORTS.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {l.rows.length ? (
                <div className="dash-table-wrap sa-table-wrap">
                  <table className="dash-table">
                    <thead>
                      <tr>
                        <th scope="col">Location</th>
                        <th scope="col">Orders</th>
                        <th scope="col">
                          Unique customers
                          <MetricHelp label="Unique customers">Different customer accounts with a paid order delivered here in the period. One customer ordering three times counts once.</MetricHelp>
                        </th>
                        <th scope="col">Sales</th>
                        <th scope="col">Share of sales</th>
                      </tr>
                    </thead>
                    <tbody>
                      {l.rows.map((r) => (
                        <tr key={r.key}>
                          <th scope="row">
                            {r.label}
                            {r.division && f.groupBy !== 'division' && <small className="aa-sub"> {r.division} Division</small>}
                          </th>
                          <td>{formatCount(r.orders)}</td>
                          <td>{formatCount(r.customers)}</td>
                          <td>{formatPrice(r.revenue)}</td>
                          <td>{formatPercent(r.share)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="sa-muted">No orders match these filters.</p>
              )}
              {l.pages > 1 && (
                <div className="admin-pager">
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => setF((o) => ({ ...o, page: l.page - 1 }))} disabled={l.page <= 1 || section.loading}>
                    <ChevronLeft size={15} aria-hidden="true" /> Previous
                  </button>
                  <span>
                    Page {l.page} of {l.pages} · {formatCount(l.total)} locations
                  </span>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => setF((o) => ({ ...o, page: l.page + 1 }))} disabled={l.page >= l.pages || section.loading}>
                    Next <ChevronRight size={15} aria-hidden="true" />
                  </button>
                </div>
              )}
            </>
          )
        }
      </SectionBody>
    </section>
  );
}
