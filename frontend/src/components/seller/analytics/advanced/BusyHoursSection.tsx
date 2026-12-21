import { CalendarClock, Clock, Flame, Moon, Timer } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { sellerAnalyticsApi } from '../../../../api/sellerAnalyticsApi.ts';
import type { AnalyticsQuery, BusyHours } from '../../../../types/analytics.ts';
import { HEAT_LABELS, heatLevel, slotLabel, slotTick } from '../../../../utils/advancedAnalytics.ts';
import { formatCount } from '../../../../utils/dashboard.ts';
import { formatPrice } from '../../../../utils/format.js';
import ChartCard from '../../../admin/ChartCard.tsx';
import { SectionOr, useSection } from '../Section.tsx';
import ExportButton from './ExportButton.tsx';

const SHORT = (day: string) => day.slice(0, 3);

/** Day × 3-hour grid. Arrow keys move between cells; hovering or focusing one shows its numbers. */
function Heatmap({ data }: { data: BusyHours }) {
  const [active, setActive] = useState<[number, number] | null>(null);
  const max = Math.max(...data.cells.flat().map((c) => c.orders));
  const move = (e: KeyboardEvent, d: number, s: number) => {
    const step: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (!step[e.key]) return;
    e.preventDefault();
    const nd = Math.min(data.days.length - 1, Math.max(0, d + step[e.key][0]));
    const ns = Math.min(data.slots.length - 1, Math.max(0, s + step[e.key][1]));
    (e.currentTarget.closest('table')?.querySelector(`[data-cell="${nd}-${ns}"]`) as HTMLElement | null)?.focus();
  };
  const cur = active ? data.cells[active[0]][active[1]] : null;

  return (
    <div className="aa-heat">
      <table className="aa-heat__grid" aria-label={`Orders by day and time, ${data.timezone}`}>
        <thead>
          <tr>
            <td />
            {data.slots.map((s) => (
              <th key={s} scope="col">
                {slotTick(s)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.days.map((day, d) => (
            <tr key={day}>
              <th scope="row">
                <span className="aa-heat__long">{day}</span>
                <span className="aa-heat__short" aria-hidden="true">
                  {SHORT(day)}
                </span>
              </th>
              {data.slots.map((s, i) => {
                const c = data.cells[d][i];
                const level = heatLevel(c.orders, max);
                return (
                  <td key={s}>
                    <span
                      role="img"
                      tabIndex={d === 0 && i === 0 ? 0 : -1}
                      data-cell={`${d}-${i}`}
                      className={`aa-heat__cell aa-heat__cell--${level} ${active?.[0] === d && active?.[1] === i ? 'is-active' : ''}`}
                      aria-label={`${day}, ${slotLabel(s)}: ${formatCount(c.orders)} order${c.orders === 1 ? '' : 's'}, ${formatPrice(c.sales)} sales`}
                      onMouseEnter={() => setActive([d, i])}
                      onMouseLeave={() => setActive(null)}
                      onFocus={() => setActive([d, i])}
                      onBlur={() => setActive(null)}
                      onKeyDown={(e) => move(e, d, i)}
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="aa-heat__tip" role="status" aria-live="polite">
        {cur && active ? (
          <>
            <strong>{data.days[active[0]]}</strong>
            <span>{slotLabel(data.slots[active[1]])}</span>
            <span>
              Orders: <b>{formatCount(cur.orders)}</b>
            </span>
            <span>
              Sales: <b>{formatPrice(cur.sales)}</b>
            </span>
          </>
        ) : (
          <span className="sa-muted">Point at a cell (or tab into the grid and use the arrow keys) to see its orders and sales.</span>
        )}
      </div>
      <ul className="aa-heat__legend" aria-label="Colour scale">
        {HEAT_LABELS.map((label, l) => (
          <li key={label}>
            <i className={`aa-heat__cell aa-heat__cell--${l}`} aria-hidden="true" />
            {label}
          </li>
        ))}
        {max > 0 && <li className="aa-heat__max">Peak = {formatCount(max)} orders in a slot</li>}
      </ul>
    </div>
  );
}

function HeatTable({ data }: { data: BusyHours }) {
  return (
    <table className="dash-table">
      <thead>
        <tr>
          <th scope="col">Day</th>
          {data.slots.map((s) => (
            <th key={s} scope="col">
              {slotLabel(s)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.days.map((day, d) => (
          <tr key={day}>
            <th scope="row">{day}</th>
            {data.cells[d].map((c, i) => (
              <td key={i}>{c.orders ? `${formatCount(c.orders)} · ${formatPrice(c.sales)}` : '0'}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Insight({ icon: Icon, label, value, note }: { icon: typeof Clock; label: string; value: string; note?: string }) {
  return (
    <div className="aa-insight">
      <Icon size={18} aria-hidden="true" />
      <span>{label}</span>
      <strong>{value}</strong>
      {note && <small>{note}</small>}
    </div>
  );
}

// Section 2: when customers place orders, by the order's own time in Bangladesh, in 3-hour slots.
export default function BusyHoursSection({ query, queryKey }: { query: AnalyticsQuery; queryKey: string }) {
  const section = useSection<BusyHours>(() => sellerAnalyticsApi.busyHours(query).then((r) => r.analytics), queryKey);
  return (
    <div id="busy-hours" className="aa-section">
      <SectionOr section={section} title="Busy hours" height={300}>
        {(b) => {
          const i = b.insights;
          const dayTotal = (d: number) => b.cells[d].reduce((n, c) => n + c.orders, 0);
          const slotTotal = (s: number) => b.cells.reduce((n, d) => n + d[s].orders, 0);
          return (
            <ChartCard
              title="Busy hours"
              subtitle={`When your orders come in, by the time they were placed (${b.timezone}). Cancelled orders are left out; sales count once paid.`}
              busy={section.loading}
              figures={
                <div className="aa-insights">
                  <Insight icon={CalendarClock} label="Busiest day" value={i.busiestDay === null ? '—' : b.days[i.busiestDay]} note={i.busiestDay === null ? undefined : `${formatCount(dayTotal(i.busiestDay))} orders`} />
                  <Insight icon={Clock} label="Busiest time" value={i.busiestSlot === null ? '—' : slotLabel(b.slots[i.busiestSlot])} note={i.busiestSlot === null ? undefined : `${formatCount(slotTotal(i.busiestSlot))} orders`} />
                  <Insight icon={Flame} label="Peak period" value={i.peak ? `${SHORT(b.days[i.peak.day])}, ${slotLabel(b.slots[i.peak.slot])}` : '—'} note={i.peak ? `${formatCount(i.peak.orders)} orders` : undefined} />
                  <Insight icon={Moon} label="Least active day" value={i.quietestDay === null ? '—' : b.days[i.quietestDay]} note={i.quietestDay === null ? undefined : `${formatCount(dayTotal(i.quietestDay))} orders`} />
                  <Insight icon={Timer} label="Orders per hour" value={i.averagePerHour.toLocaleString('en-IN', { maximumFractionDigits: 2 })} note={`${formatCount(b.totals.orders)} orders · ${formatPrice(b.totals.sales)}`} />
                </div>
              }
              table={<HeatTable data={b} />}
              footer={
                <span className="aa-foot-row">
                  <span>Empty slots are real zeros: nothing was ordered then.</span>
                  <ExportButton query={query} section="busy-hours" label="busy hours" />
                </span>
              }
            >
              {b.totals.orders ? (
                <Heatmap data={b} />
              ) : (
                <div className="sa-empty">
                  <CalendarClock size={22} aria-hidden="true" />
                  <strong>No orders in this period</strong>
                  <span>The grid fills in as customers order your products.</span>
                </div>
              )}
            </ChartCard>
          );
        }}
      </SectionOr>
    </div>
  );
}
