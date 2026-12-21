import { AlertTriangle, Info, Lightbulb, TrendingUp } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { DiscoveryInsight } from '../../../../types/discovery.ts';

const ICONS = { warning: AlertTriangle, good: TrendingUp, info: Info };
const TONE_LABEL = { warning: 'Needs attention', good: 'Going well', info: 'Worth knowing' };

// "What stands out": findings the server worked out from the period's real figures. Each says what was measured, never
// why it happened. Nothing is shown when there is nothing to say.
export default function DiscoveryInsights({ insights, title = 'What stands out', id }: { insights: DiscoveryInsight[]; title?: string; id: string }) {
  if (!insights.length) return null;
  return (
    <section className="dash-card pd-insights-card" aria-labelledby={id}>
      <header className="dash-card__head">
        <div>
          <h3 id={id}>
            <Lightbulb size={18} aria-hidden="true" /> {title}
          </h3>
          <p>From this period’s figures. They show what happened, not why.</p>
        </div>
      </header>
      <ul className="pd-insights">
        {insights.map((i) => {
          const Icon = ICONS[i.tone];
          return (
            <li key={`${i.kind}|${i.productId ?? i.query ?? ''}`} className={`pd-insight pd-insight--${i.tone}`}>
              <span className="pd-insight__icon" aria-hidden="true">
                <Icon size={17} />
              </span>
              <span className="pd-insight__text">
                <span className="sr-only">{TONE_LABEL[i.tone]}: </span>
                <strong>{i.title}</strong>
                <span>{i.detail}</span>
                {i.productId && (
                  <Link to={`/seller/products/${i.productId}/edit`} className="pd-insight__link">
                    Edit product
                  </Link>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
