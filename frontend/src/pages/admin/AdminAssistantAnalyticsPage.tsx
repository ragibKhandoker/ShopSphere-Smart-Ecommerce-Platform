import type { AssistantAnalyticsResponse, AssistantToolName } from '@shopsphere/shared';
import { AlertCircle, Bot, CheckCircle2, Clock, MessagesSquare, ShieldAlert, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { adminAssistantApi } from '../../api/assistantApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import ChartCard from '../../components/admin/ChartCard.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import { readApiError } from '../../utils/accountValidation.ts';

const TOOL_LABELS: Record<AssistantToolName, string> = {
  search_products: 'Search products',
  get_product_details: 'Product details',
  compare_products: 'Compare products',
  get_product_reviews: 'Product reviews',
  get_related_products: 'Related products',
  search_help_articles: 'Search help articles',
  get_help_article: 'Read help article',
  get_policy_information: 'Store policies',
  get_my_orders: 'My orders',
  get_my_order_details: 'Order details',
  get_my_order_tracking: 'Order tracking',
  get_my_order_cancellation_eligibility: 'Can I cancel?',
  get_my_order_return_eligibility: 'Can I return?',
};

const LANGUAGE_LABELS = { en: 'English', bn: 'Bangla', banglish: 'Banglish' } as const;
const DAYS = [7, 30, 90] as const;

const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '—');
const seconds = (ms: number) => (ms ? `${(ms / 1000).toFixed(1)} s` : '—');
const compact = (n: number) => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

/** One bar per day: questions asked. One series, so no legend; a tooltip on each bar, and the table view. */
function DailyBars({ daily }: { daily: AssistantAnalyticsResponse['daily'] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...daily.map((d) => d.requests));
  if (!daily.length) return <p className="aia-empty">No questions in this period yet.</p>;
  return (
    <div className="aia-bars" role="img" aria-label="Questions asked per day" onMouseLeave={() => setActive(null)}>
      <span className="aia-bars__max">{max}</span>
      <div className="aia-bars__plot">
        {daily.map((d, i) => (
          <button
            key={d.day}
            type="button"
            className={`aia-bars__slot${active === i ? ' is-active' : ''}`}
            onMouseEnter={() => setActive(i)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
            aria-label={`${d.day}: ${d.requests} questions, ${d.toolCalls} tool calls, ${d.failed} failed`}
          >
            <span className="aia-bars__bar" style={{ height: `${Math.max(2, (d.requests / max) * 100)}%` }} />
            {active === i && (
              <span className="aia-bars__tip" role="tooltip">
                <strong>{d.day}</strong>
                <span>{d.requests} questions</span>
                <span>{d.toolCalls} tool calls</span>
                {d.failed > 0 && <span>{d.failed} failed</span>}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="aia-bars__axis">
        <span>{daily[0].day}</span>
        <span>{daily.at(-1)!.day}</span>
      </div>
    </div>
  );
}

// /admin/assistant: how the shopping assistant is used (docs/AI_TOOL_BASED_ANSWERS.md). From usage records only:
// no message text, no customer accounts.
export default function AdminAssistantAnalyticsPage() {
  const [days, setDays] = useState<(typeof DAYS)[number]>(30);
  const [data, setData] = useState<AssistantAnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    document.title = 'AI assistant | ShopSphere Admin';
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    adminAssistantApi
      .analytics(days)
      .then((res) => alive && setData(res))
      .catch((err) => alive && setError(readApiError(err).message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [days, attempt]);

  const t = data?.totals;
  return (
    <AccountPanel
      title="AI shopping assistant"
      description={
        <>
          How customers use the assistant and its tools. Its answers come from the catalogue, the <Link to="/admin/help-articles">Help articles</Link> and customers’ own orders.
        </>
      }
      action={
        <div className="hlp-tabs" role="group" aria-label="Period">
          {DAYS.map((d) => (
            <button key={d} type="button" className={days === d ? 'is-active' : ''} aria-pressed={days === d} onClick={() => setDays(d)}>
              {d} days
            </button>
          ))}
        </div>
      }
    >
      {error ? (
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : (
        <div className="aia">
          <div className="aia-stats">
            <StatisticsCard title="Questions" value={t ? t.requests.toLocaleString('en-US') : '—'} icon={MessagesSquare} loading={loading && !data} hint={t ? `${t.conversations} new conversations` : undefined} />
            <StatisticsCard title="Answered" value={t ? pct(t.answered, t.requests) : '—'} icon={CheckCircle2} tone="success" loading={loading && !data} hint={t ? `${t.failed} failed · ${t.refused} declined` : undefined} />
            <StatisticsCard title="Tool calls" value={t ? t.toolCalls.toLocaleString('en-US') : '—'} icon={Wrench} tone="info" loading={loading && !data} hint={t?.requests ? `${(t.toolCalls / t.requests).toFixed(1)} per question` : undefined} />
            <StatisticsCard title="Average answer time" value={t ? seconds(t.avgDurationMs) : '—'} icon={Clock} tone="accent" loading={loading && !data} hint={t ? `${compact(t.inputTokens)} in · ${compact(t.outputTokens)} out tokens` : undefined} />
          </div>

          {data && (
            <>
              <ChartCard
                title="Questions per day"
                subtitle={`Last ${data.days} days, Bangladesh time`}
                busy={loading}
                table={
                  <table className="aia-table">
                    <thead>
                      <tr>
                        <th scope="col">Day</th>
                        <th scope="col">Questions</th>
                        <th scope="col">Tool calls</th>
                        <th scope="col">Failed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.daily.map((d) => (
                        <tr key={d.day}>
                          <td>{d.day}</td>
                          <td>{d.requests}</td>
                          <td>{d.toolCalls}</td>
                          <td>{d.failed}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                }
              >
                <DailyBars daily={data.daily} />
              </ChartCard>

              <section className="aia-section" aria-labelledby="aia-tools">
                <h3 id="aia-tools">
                  <Bot size={18} aria-hidden="true" /> Tools
                </h3>
                <div className="aia-scroll">
                  <table className="aia-table">
                    <thead>
                      <tr>
                        <th scope="col">Tool</th>
                        <th scope="col">Calls</th>
                        <th scope="col">Succeeded</th>
                        <th scope="col">Errors</th>
                        <th scope="col">Sign-in needed</th>
                        <th scope="col">Avg. time</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.tools.map((tool) => (
                        <tr key={tool.tool} className={tool.calls ? '' : 'is-unused'}>
                          <th scope="row">
                            {TOOL_LABELS[tool.tool] ?? tool.tool}
                            <code>{tool.tool}</code>
                          </th>
                          <td>{tool.calls}</td>
                          <td>{pct(tool.succeeded, tool.calls)}</td>
                          <td>{tool.failed}</td>
                          <td>{tool.denied}</td>
                          <td>{tool.calls ? `${tool.avgDurationMs} ms` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <div className="aia-split">
                <section className="aia-section" aria-labelledby="aia-errors">
                  <h3 id="aia-errors">
                    <ShieldAlert size={18} aria-hidden="true" /> Most common problems
                  </h3>
                  {data.errors.length === 0 ? (
                    <p className="aia-empty">No problems recorded.</p>
                  ) : (
                    <ul className="aia-list">
                      {data.errors.map((e) => (
                        <li key={e.code}>
                          <code>{e.code}</code>
                          <strong>{e.count}</strong>
                        </li>
                      ))}
                    </ul>
                  )}
                  {data.totals.fallbacks > 0 && <p className="aia-note">{data.totals.fallbacks} answers came from the fallback model after the main model declined.</p>}
                </section>
                <section className="aia-section" aria-labelledby="aia-langs">
                  <h3 id="aia-langs">Languages</h3>
                  {data.languages.length === 0 ? (
                    <p className="aia-empty">No questions yet.</p>
                  ) : (
                    <ul className="aia-list">
                      {data.languages.map((l) => (
                        <li key={l.language}>
                          <span>{LANGUAGE_LABELS[l.language] ?? l.language}</span>
                          <strong>
                            {l.count} <small>({pct(l.count, data.totals.requests)})</small>
                          </strong>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </>
          )}
        </div>
      )}
    </AccountPanel>
  );
}
