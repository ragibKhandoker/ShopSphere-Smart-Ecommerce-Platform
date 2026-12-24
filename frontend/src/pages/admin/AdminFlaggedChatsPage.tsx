import type { ChatFlagAnalyticsResponse, ChatFlagCategory, ChatFlagListResponse, ChatFlagQuery, ChatFlagSeverity, ChatFlagSort, ChatFlagSource, ChatFlagSummary } from '@shopsphere/shared';
import { Eye, Search, ShieldCheck, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { flaggedChatApi } from '../../api/flaggedChatApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import Pager from '../../components/common/Pager.tsx';
import FlagAccess from '../../components/flaggedChats/FlagAccess.tsx';
import FlagAnalytics from '../../components/flaggedChats/FlagAnalytics.tsx';
import FlagAuditLog from '../../components/flaggedChats/FlagAuditLog.tsx';
import FlagSettings from '../../components/flaggedChats/FlagSettings.tsx';
import { FlagStatusBadge, LoadError, NoAccess, SeverityBadge, Skeleton } from '../../components/flaggedChats/flagUi.tsx';
import useChatFlagAccess from '../../hooks/useChatFlagAccess.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { CATEGORY_LABELS, FLAG_STATUS_LABELS, isSearchable, keysOf, SEVERITY_LABELS, SOURCE_LABELS } from '../../utils/flaggedChats.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

// /admin/flagged-chats (docs/FLAGGED_CHATS.md): conversations with the shopping assistant that the system flagged. Metadata
// only: a conversation is opened on its own page, which records who read it and why. Tabs for super admins: the
// access log, who has access, and the settings. The filters are in the address, so "back" from a review returns to them;
// what is searched for is not, as it can be an email address.

type Tab = 'flags' | 'analytics' | 'log' | 'access' | 'settings';
const TABS: [Tab, string, boolean][] = [
  ['flags', 'Flags', false],
  ['analytics', 'Analytics', false],
  ['log', 'Access log', true],
  ['access', 'Who has access', true],
  ['settings', 'Settings', true],
];
const STATUS_FILTERS: [NonNullable<ChatFlagQuery['status']>, string][] = [['all', 'Any'], ['open', 'Open'], ['overdue', 'Overdue'], ...keysOf(FLAG_STATUS_LABELS).map((s): [typeof s, string] => [s, FLAG_STATUS_LABELS[s]])];
const SORTS: [ChatFlagSort, string][] = [
  ['newest', 'Newest first'],
  ['oldest', 'Oldest first'],
  ['severity', 'Most severe first'],
  ['status', 'By status'],
];
const PERIODS = [7, 30, 90];

function FlagRow({ flag }: { flag: ChatFlagSummary }) {
  return (
    <tr>
      <th scope="row" data-label="Flag">
        <Link to={`/admin/flagged-chats/${flag.id}`}>{flag.reference}</Link>
        <small className="fc-id" title={flag.conversationId}>
          Conversation …{flag.conversationId.slice(-8)}
        </small>
      </th>
      <td data-label="Customer">
        {flag.customer ? (
          <>
            {flag.customer.name || 'No name'}
            <small>{flag.customer.email}</small>
            <small className="fc-id" title={flag.customer.id}>
              Id …{flag.customer.id.slice(-8)}
            </small>
          </>
        ) : (
          <span className="mod-muted">Guest or deleted account</span>
        )}
      </td>
      <td data-label="Found" className="fc-wrap">
        <strong>{CATEGORY_LABELS[flag.category]}</strong>
        <small>{flag.reason}</small>
        <small>
          {SOURCE_LABELS[flag.source]} · {flag.flaggedMessages} {flag.flaggedMessages === 1 ? 'message' : 'messages'}
        </small>
      </td>
      <td data-label="Severity, status">
        <span className="fc-state">
          <SeverityBadge severity={flag.severity} />
          <FlagStatusBadge status={flag.status} />
        </span>
        {flag.overdue && <small className="fc-late">Overdue</small>}
      </td>
      <td data-label="Assigned to">{flag.assignedTo?.name ?? <span className="mod-muted">Nobody</span>}</td>
      <td data-label="Flagged" className="fc-date">
        {formatDateTime(flag.createdAt)}
      </td>
      <td className="fc-table__action">
        <Link to={`/admin/flagged-chats/${flag.id}`} className="btn btn--ghost btn--sm" aria-label={`${flag.can.read ? 'Review' : 'View'} ${flag.reference}`}>
          <Eye size={14} aria-hidden="true" /> {flag.can.read ? 'Review' : 'View'}
        </Link>
      </td>
    </tr>
  );
}

export default function AdminFlaggedChatsPage() {
  const level = useChatFlagAccess();
  const [params, setParams] = useSearchParams();
  const get = (key: string, fallback = 'all') => params.get(key) ?? fallback;
  const tab = (TABS.find(([t, , superOnly]) => t === get('tab', 'flags') && (!superOnly || level === 'super'))?.[0] ?? 'flags') as Tab;
  const page = Math.max(1, Number(params.get('page')) || 1);
  const query: ChatFlagQuery = {
    status: get('status') as ChatFlagQuery['status'],
    severity: get('severity') as ChatFlagSeverity,
    category: get('category') as ChatFlagCategory,
    source: get('source') as ChatFlagSource,
    assignedTo: params.get('assigned') ?? undefined,
    from: params.get('from') ?? undefined,
    to: params.get('to') ?? undefined,
    sort: get('sort', 'newest') as ChatFlagSort,
  };
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const [days, setDays] = useState(30);
  const [data, setData] = useState<ChatFlagListResponse | null>(null);
  const [stats, setStats] = useState<ChatFlagAnalyticsResponse | null>(null);
  const [error, setError] = useState('');
  const [statsError, setStatsError] = useState('');
  const [loading, setLoading] = useState(true);
  const [statsLoading, setStatsLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const withEmail = level !== 'support';
  const text = typed.trim();
  const incomplete = text !== '' && !isSearchable(text, withEmail);

  useEffect(() => {
    document.title = 'Flagged by System | ShopSphere Admin';
  }, []);

  const set = (changes: Record<string, string | undefined>) =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old);
        if (!('page' in changes)) next.delete('page');
        for (const [k, v] of Object.entries(changes)) {
          if (!v || (v === 'all' && k !== 'tab')) next.delete(k);
          else next.set(k, v);
        }
        return next;
      },
      { replace: true },
    );

  // While typing nothing is asked; half a second after a whole reference, id or address it is.
  useEffect(() => {
    if (incomplete || text === search) return;
    const timer = setTimeout(() => {
      setSearch(text);
      set({});
    }, 450);
    return () => clearTimeout(timer);
  }, [text, incomplete, search]);

  const key = JSON.stringify(query);
  useEffect(() => {
    if (!level || tab !== 'flags') return;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    flaggedChatApi
      .list({ ...(JSON.parse(key) as ChatFlagQuery), search: search || undefined, page, limit: 20 }, controller.signal)
      .then(setData)
      .catch((err) => !controller.signal.aborted && setError(readApiError(err).message))
      .finally(() => !controller.signal.aborted && setLoading(false));
    return () => controller.abort();
  }, [level, tab, key, search, page, attempt]);

  const wantsStats = tab === 'flags' || tab === 'analytics';
  useEffect(() => {
    if (!level || !wantsStats) return;
    const controller = new AbortController();
    setStatsLoading(true);
    setStatsError('');
    flaggedChatApi
      .analytics(days, controller.signal)
      .then(setStats)
      .catch((err) => !controller.signal.aborted && setStatsError(readApiError(err).message))
      .finally(() => !controller.signal.aborted && setStatsLoading(false));
    return () => controller.abort();
  }, [level, wantsStats, days, attempt]);

  const c = stats?.cards;
  const cards: { label: string; value?: number; tone: string; filter: Record<string, string | undefined> }[] = [
    { label: 'Flagged conversations', value: c?.conversations, tone: '', filter: {} },
    { label: 'New', value: c?.new, tone: '', filter: { status: 'new' } },
    { label: 'Under review', value: c?.underReview, tone: '', filter: { status: 'under_review' } },
    { label: 'Critical, open', value: c?.critical, tone: c?.critical ? 'critical' : '', filter: { status: 'open', severity: 'critical' } },
    { label: 'Escalated', value: c?.escalated, tone: c?.escalated ? 'serious' : '', filter: { status: 'escalated' } },
    { label: 'Overdue', value: c?.overdue, tone: c?.overdue ? 'warn' : '', filter: { status: 'overdue' } },
    { label: 'Resolved', value: c?.resolved, tone: 'good', filter: { status: 'resolved' } },
  ];
  const NONE = { status: undefined, severity: undefined, category: undefined, source: undefined, assigned: undefined, from: undefined, to: undefined };
  const filtered = Boolean(search || Object.keys(NONE).some((k) => params.has(k)));
  const reset = () => {
    setTyped('');
    setSearch('');
    set(NONE);
  };

  const select = (name: string, label: string, options: [string, string][], value: string) => (
    <label>
      <span>{label}</span>
      <select value={value} onChange={(e) => set({ [name]: e.target.value })}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
  const any = <K extends string>(labels: Record<K, string>): [string, string][] => [['all', 'Any'], ...keysOf(labels).map((k): [string, string] => [k, labels[k]])];

  return (
    <AccountPanel
      title="Flagged by System"
      description="Conversations with the shopping assistant that the system flagged for review. A flag is a reason to look, never proof, and nobody is blocked because of one. Every time a conversation is opened, it is recorded."
    >
      {level === undefined ? (
        <Skeleton />
      ) : level === null ? (
        <NoAccess />
      ) : (
        <div className="pa fc">
          <div className="fc-tabs">
            <div className="hlp-tabs" role="tablist" aria-label="Flagged by System">
              {TABS.filter(([, , superOnly]) => !superOnly || level === 'super').map(([t, label]) => (
                <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'is-active' : ''} onClick={() => set({ tab: t === 'flags' ? undefined : t })}>
                  {label}
                </button>
              ))}
            </div>
          </div>

          {tab === 'log' && <FlagAuditLog />}
          {tab === 'access' && <FlagAccess />}
          {tab === 'settings' && <FlagSettings />}

          {tab === 'analytics' && (
            <>
              <div className="hlp-tabs hlp-tabs--small fc-self-start" role="group" aria-label="Period">
                {PERIODS.map((d) => (
                  <button key={d} type="button" className={days === d ? 'is-active' : ''} aria-pressed={days === d} onClick={() => setDays(d)}>
                    {d} days
                  </button>
                ))}
              </div>
              {statsError ? <LoadError message={statsError} onRetry={() => setAttempt((n) => n + 1)} /> : stats ? <FlagAnalytics data={stats} busy={statsLoading} /> : <Skeleton />}
            </>
          )}

          {tab === 'flags' && (
            <>
              <div className="pa-stats fc-stats" aria-label="Summary">
                {cards.map((card) => (
                  <button key={card.label} type="button" className={`pa-stat cod-stat ${card.tone ? `is-${card.tone}` : ''}`} onClick={() => set({ ...NONE, ...card.filter })} title={`Show: ${card.label.toLowerCase()}`}>
                    <span>{card.label}</span>
                    <strong>{card.value === undefined ? '—' : card.value.toLocaleString()}</strong>
                  </button>
                ))}
              </div>

              <div className="pa-filters" role="group" aria-label="Filters">
                <div className="fc-search">
                  <div className="hlp-admin-search">
                    <Search size={16} aria-hidden="true" />
                    <input
                      type="text"
                      inputMode="search"
                      autoComplete="off"
                      value={typed}
                      maxLength={254}
                      onChange={(e) => setTyped(e.target.value)}
                      placeholder={withEmail ? 'Flag, conversation or customer id, or email' : 'Flag, conversation or customer id'}
                      aria-label="Search flags"
                      aria-describedby="fc-search-hint"
                    />
                    {typed && (
                      <button type="button" className="fc-clear" aria-label="Clear search" onClick={() => setTyped('')}>
                        <X size={15} />
                      </button>
                    )}
                  </div>
                  <small id="fc-search-hint" aria-live="polite">
                    {incomplete ? `Type or paste the whole ${withEmail ? 'id or email address' : 'id'}, e.g. FLG-261224-7QK4M` : ''}
                  </small>
                </div>
                {select('status', 'Status', STATUS_FILTERS, query.status ?? 'all')}
                {select('severity', 'Severity', any(SEVERITY_LABELS), query.severity ?? 'all')}
                {select('category', 'Category', any(CATEGORY_LABELS), query.category ?? 'all')}
                {select('source', 'Found by', any(SOURCE_LABELS), query.source ?? 'all')}
                {select(
                  'assigned',
                  'Assigned to',
                  [
                    ['all', 'Anybody'],
                    ['me', 'Me'],
                    ['none', 'Nobody'],
                    ...(query.assignedTo && !['me', 'none'].includes(query.assignedTo) ? ([[query.assignedTo, 'This admin']] as [string, string][]) : []),
                  ],
                  query.assignedTo ?? 'all',
                )}
                <label>
                  <span>From</span>
                  <input type="date" value={query.from ?? ''} max={query.to} onChange={(e) => set({ from: e.target.value })} />
                </label>
                <label>
                  <span>To</span>
                  <input type="date" value={query.to ?? ''} min={query.from} onChange={(e) => set({ to: e.target.value })} />
                </label>
                {select('sort', 'Sort by', SORTS, query.sort ?? 'newest')}
                {filtered && (
                  <button type="button" className="btn btn--ghost btn--sm" onClick={reset}>
                    Clear filters
                  </button>
                )}
              </div>

              {error ? (
                <LoadError message={error} onRetry={() => setAttempt((n) => n + 1)} />
              ) : !data ? (
                <Skeleton />
              ) : !data.flags.length ? (
                <div className="mod-empty">
                  <ShieldCheck size={28} aria-hidden="true" />
                  <strong>{filtered ? 'No flags match' : 'Nothing is flagged'}</strong>
                  <p>{filtered ? 'Try other filters.' : 'Conversations the system finds suspicious appear here.'}</p>
                </div>
              ) : (
                <>
                  <p className="fc-count" role="status">
                    {data.total.toLocaleString()} {data.total === 1 ? 'flag' : 'flags'}
                  </p>
                  <div className={`hlp-admin-table ${loading ? 'is-loading' : ''}`}>
                    <table className="aia-table fc-table">
                      <thead>
                        <tr>
                          <th scope="col">Flag</th>
                          <th scope="col">Customer</th>
                          <th scope="col">What was found</th>
                          <th scope="col">Severity, status</th>
                          <th scope="col">Assigned to</th>
                          <th scope="col">Flagged</th>
                          <th scope="col">
                            <span className="sr-only">Actions</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.flags.map((f) => (
                          <FlagRow key={f.id} flag={f} />
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <Pager page={data.page} pages={data.pages} disabled={loading} onPage={(p) => set({ page: String(p) })} />
                </>
              )}
            </>
          )}
        </div>
      )}
    </AccountPanel>
  );
}
