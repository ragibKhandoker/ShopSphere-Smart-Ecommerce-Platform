import { BarChart3, Table2 } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

interface ChartCardProps {
  title: string;
  subtitle?: ReactNode;
  /** Headline figures shown under the title. */
  figures?: ReactNode;
  /** The same numbers as a table, for screen readers and anyone who prefers to read values. */
  table?: ReactNode;
  footer?: ReactNode;
  busy?: boolean;
  className?: string;
  children: ReactNode;
}

// Card that frames one chart: title, key figures, the chart, and a "Table" toggle.
export default function ChartCard({ title, subtitle, figures, table, footer, busy, className = '', children }: ChartCardProps) {
  const [showTable, setShowTable] = useState(false);
  const titleId = useId();

  return (
    <section className={`dash-card ${busy ? 'is-busy' : ''} ${className}`} aria-labelledby={titleId} aria-busy={busy}>
      <header className="dash-card__head">
        <div>
          <h3 id={titleId}>{title}</h3>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {table && (
          <div className="dash-view-toggle" role="group" aria-label={`${title}: view as`}>
            <button type="button" aria-pressed={!showTable} onClick={() => setShowTable(false)} title="Chart view">
              <BarChart3 size={15} aria-hidden="true" />
              <span className="sr-only">Chart</span>
            </button>
            <button type="button" aria-pressed={showTable} onClick={() => setShowTable(true)} title="Table view">
              <Table2 size={15} aria-hidden="true" />
              <span className="sr-only">Table</span>
            </button>
          </div>
        )}
      </header>
      {figures && <div className="dash-card__figures">{figures}</div>}
      <div className="dash-card__body">{showTable && table ? <div className="dash-table-wrap">{table}</div> : children}</div>
      {footer && <footer className="dash-card__foot">{footer}</footer>}
    </section>
  );
}

/** One "label + big number" pair in a chart card's header row. */
export function Figure({ label, value, note }: { label: string; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="dash-figure">
      <span>{label}</span>
      <strong>{value}</strong>
      {note && <small>{note}</small>}
    </div>
  );
}
