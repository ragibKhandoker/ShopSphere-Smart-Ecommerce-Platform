import { AlertCircle, BadgeDollarSign, CalendarCheck, CalendarClock, Eye, Flag, Megaphone, Pause, Pencil, Play, Plus, Search, SearchX, ShoppingCart, Trash2, X, XCircle, Zap } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { adminCampaignApi } from '../../api/campaignApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import CampaignStatusBadge from '../../components/campaigns/CampaignStatusBadge.tsx';
import { STATUS_LABELS, TYPE_LABELS } from '../../components/campaigns/campaignLabels.ts';
import useCampaignActions, { actionsFor, type CampaignAction } from '../../components/campaigns/useCampaignActions.tsx';
import Pagination from '../../components/common/Pagination.tsx';
import type { CampaignStatusFilter, CampaignType } from '../../types/campaign.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDateTime } from '../../utils/orderStatus.ts';

const STATUS_TABS: CampaignStatusFilter[] = ['all', 'active', 'scheduled', 'paused', 'draft', 'completed', 'cancelled'];
const TYPES = Object.keys(TYPE_LABELS) as CampaignType[];

type Page = Awaited<ReturnType<typeof adminCampaignApi.list>>;

const ACTION_BUTTON: Record<CampaignAction, { label: string; icon: typeof Pause; danger?: boolean }> = {
  pause: { label: 'Pause', icon: Pause },
  resume: { label: 'Resume', icon: Play },
  cancel: { label: 'Cancel', icon: XCircle, danger: true },
  delete: { label: 'Delete', icon: Trash2, danger: true },
};

// /admin/campaigns: every flash sale and campaign (docs/CAMPAIGNS.md), with figures from real orders.
export default function AdminCampaignsPage() {
  const [params, setParams] = useSearchParams();
  const rawStatus = params.get('status') as CampaignStatusFilter | null;
  const status: CampaignStatusFilter = rawStatus && STATUS_TABS.includes(rawStatus) ? rawStatus : 'all';
  const rawType = params.get('type') as CampaignType | null;
  const type = rawType && TYPES.includes(rawType) ? rawType : 'all';
  const search = params.get('search') ?? '';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);

  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [text, setText] = useState(search);
  const call = useRef(0);

  const load = useCallback(async () => {
    const mine = ++call.current;
    setLoading(true);
    setError('');
    try {
      const next = await adminCampaignApi.list({ status, type, search, page, limit: 10 });
      if (mine === call.current) setData(next);
    } catch (err) {
      if (mine === call.current) setError(readApiError(err).message);
    } finally {
      if (mine === call.current) setLoading(false);
    }
  }, [status, type, search, page]);

  useEffect(() => {
    document.title = 'Flash Sales & Campaigns | Admin';
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => setText(search), [search]);

  const { ask, dialog } = useCampaignActions(() => load());

  const queryFor = (changes: { status?: CampaignStatusFilter; type?: string; search?: string; page?: number }) => {
    const next = { status, type, search, page: 1, ...changes };
    const q = new URLSearchParams();
    if (next.status !== 'all') q.set('status', next.status);
    if (next.type !== 'all') q.set('type', next.type);
    if (next.search) q.set('search', next.search);
    if (next.page > 1) q.set('page', String(next.page));
    return q.toString();
  };
  const go = (changes: Parameters<typeof queryFor>[0]) => setParams(queryFor(changes), { preventScrollReset: true });

  const s = data?.summary;
  const cards = [
    { label: 'Total campaigns', value: s?.total, note: 'All except deleted', icon: Megaphone, tone: 'primary', tab: 'all' as const },
    { label: 'Active', value: s?.active, note: 'Prices live now', icon: Zap, tone: 'success', tab: 'active' as const },
    { label: 'Scheduled', value: s?.scheduled, note: 'Waiting to start', icon: CalendarClock, tone: 'accent', tab: 'scheduled' as const },
    { label: 'Completed', value: s?.completed, note: 'Ended on schedule', icon: CalendarCheck, tone: 'muted', tab: 'completed' as const },
  ];

  return (
    <>
      <AccountPanel
        title="Flash Sales & Campaigns"
        description="Plan sales ahead: they start and end by themselves at the times you set. Prices are worked out on the server; product prices are never changed."
        action={
          <Link to="/admin/campaigns/new" className="btn btn--primary btn--sm">
            <Plus size={16} aria-hidden="true" /> Create new campaign
          </Link>
        }
      >
        <div className="acc-stats camp-stats" aria-busy={!s}>
          {cards.map(({ label, value, note, icon: Icon, tone, tab }) => (
            <button key={label} type="button" className={`acc-stat ${status === tab ? 'is-active' : ''}`} onClick={() => go({ status: tab })}>
              <span className={`acc-stat__icon acc-stat__icon--${tone}`} aria-hidden="true">
                <Icon size={20} />
              </span>
              <span className="acc-stat__text">
                <span className="acc-stat__label">{label}</span>
                <strong>{value === undefined ? '–' : value.toLocaleString('en-IN')}</strong>
                <small>{note}</small>
              </span>
            </button>
          ))}
          <div className="acc-stat">
            <span className="acc-stat__icon acc-stat__icon--success" aria-hidden="true">
              <BadgeDollarSign size={20} />
            </span>
            <span className="acc-stat__text">
              <span className="acc-stat__label">Campaign revenue</span>
              <strong>{s ? formatPrice(s.revenue) : '–'}</strong>
              <small>Sale-price lines, less cancellations</small>
            </span>
          </div>
          <div className="acc-stat">
            <span className="acc-stat__icon acc-stat__icon--primary" aria-hidden="true">
              <ShoppingCart size={20} />
            </span>
            <span className="acc-stat__text">
              <span className="acc-stat__label">Campaign orders</span>
              <strong>{s ? s.orders.toLocaleString('en-IN') : '–'}</strong>
              <small>With a product at a sale price</small>
            </span>
          </div>
        </div>

        <div className="seller-toolbar camp-toolbar">
          <div className="admin-filters" role="group" aria-label="Filter by status">
            {STATUS_TABS.map((value) => (
              <button key={value} type="button" aria-pressed={status === value} className={status === value ? 'is-active' : ''} onClick={() => go({ status: value })}>
                {value === 'all' ? 'All' : STATUS_LABELS[value]}
              </button>
            ))}
          </div>
          <div className="camp-toolbar__right">
            <select value={type} onChange={(e) => go({ type: e.target.value })} aria-label="Campaign type" className="camp-select">
              <option value="all">All types</option>
              {TYPES.map((t) => (
                <option key={t} value={t}>
                  {TYPE_LABELS[t]}
                </option>
              ))}
            </select>
            <form
              className="seller-search"
              role="search"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                go({ search: text.trim() });
              }}
            >
              <Search size={16} aria-hidden="true" />
              <input type="search" placeholder="Campaign name" aria-label="Search campaigns" value={text} onChange={(e) => setText(e.target.value)} maxLength={80} />
              {search && (
                <button type="button" className="seller-search__clear" aria-label="Clear search" onClick={() => go({ search: '' })}>
                  <X size={15} />
                </button>
              )}
            </form>
          </div>
        </div>

        {error ? (
          <EmptyState
            icon={<AlertCircle size={26} />}
            title="Couldn’t load the campaigns"
            action={
              <button type="button" className="btn btn--ghost" onClick={load}>
                Try again
              </button>
            }
          >
            {error}
          </EmptyState>
        ) : !data ? (
          <div className="so-skeleton" aria-busy="true" aria-label="Loading campaigns">
            {[0, 1, 2].map((i) => (
              <span key={i} className="skeleton" />
            ))}
          </div>
        ) : data.campaigns.length === 0 ? (
          search || status !== 'all' || type !== 'all' ? (
            <EmptyState
              icon={<SearchX size={26} />}
              title="No campaigns here"
              action={
                <Link to="/admin/campaigns" className="btn btn--ghost">
                  Show all campaigns
                </Link>
              }
            >
              Try another filter.
            </EmptyState>
          ) : (
            <EmptyState
              icon={<Flag size={26} />}
              title="No campaigns yet"
              action={
                <Link to="/admin/campaigns/new" className="btn btn--primary">
                  <Plus size={16} aria-hidden="true" /> Create your first campaign
                </Link>
              }
            >
              Schedule a flash sale for a future date, pick products and their discounts, and it runs by itself.
            </EmptyState>
          )
        ) : (
          <>
            <div className={`camp-table-wrap ${loading ? 'is-loading' : ''}`}>
              <table className="camp-table">
                <thead>
                  <tr>
                    <th scope="col">Campaign</th>
                    <th scope="col">Type</th>
                    <th scope="col">Starts</th>
                    <th scope="col">Ends</th>
                    <th scope="col" className="num">
                      Products
                    </th>
                    <th scope="col">Status</th>
                    <th scope="col" className="camp-table__actions">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.campaigns.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <Link to={`/admin/campaigns/${c.id}`} className="camp-cell">
                          <span className="camp-cell__banner" style={c.bannerImage ? { backgroundImage: `url("${c.bannerImage}")` } : undefined} aria-hidden="true">
                            {!c.bannerImage && <Zap size={16} />}
                          </span>
                          <span>
                            <strong>{c.name}</strong>
                            <small>by {c.createdBy}</small>
                          </span>
                        </Link>
                      </td>
                      <td data-label="Type">{TYPE_LABELS[c.type]}</td>
                      <td data-label="Starts">{formatDateTime(c.startAt)}</td>
                      <td data-label="Ends">{formatDateTime(c.endAt)}</td>
                      <td data-label="Products" className="num">
                        {c.productCount}
                      </td>
                      <td data-label="Status">
                        <CampaignStatusBadge status={c.status} />
                      </td>
                      <td className="camp-table__actions">
                        <div className="camp-actions">
                          <Link to={`/admin/campaigns/${c.id}`} className="icon-btn" title="View details" aria-label={`View ${c.name}`}>
                            <Eye size={16} />
                          </Link>
                          {!['completed', 'cancelled'].includes(c.status) && (
                            <Link to={`/admin/campaigns/${c.id}/edit`} className="icon-btn" title="Edit" aria-label={`Edit ${c.name}`}>
                              <Pencil size={16} />
                            </Link>
                          )}
                          {actionsFor(c).map((a) => {
                            const { label, icon: Icon, danger } = ACTION_BUTTON[a];
                            return (
                              <button key={a} type="button" className={`icon-btn ${danger ? 'is-danger' : ''}`} title={label} aria-label={`${label} ${c.name}`} onClick={() => ask(c, a)}>
                                <Icon size={16} />
                              </button>
                            );
                          })}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={data.page} pages={data.pages} hrefFor={(p) => `/admin/campaigns?${queryFor({ page: p })}`} />
          </>
        )}
      </AccountPanel>
      {dialog}
    </>
  );
}
