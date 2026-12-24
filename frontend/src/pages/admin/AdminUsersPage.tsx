import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BadgeCheck,
  Ban,
  Copy,
  Eye,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { adminUserApi } from '../../api/adminUserApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import Avatar from '../../components/account/Avatar.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import UserStatusBadge from '../../components/admin/UserStatusBadge.tsx';
import UserStatusDialog, { type StatusChange } from '../../components/admin/UserStatusDialog.tsx';
import Pager from '../../components/common/Pager.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminUser, AdminUserSortBy, AdminUserSortOrder, AdminUserStats } from '../../types/adminUser.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import {
  DEFAULT_PAGE_SIZE,
  DEFAULT_SORT,
  FIRST_ORDER,
  isDay,
  LAST_LOGIN_LABELS,
  LAST_LOGINS,
  oneOf,
  PAGE_SIZES,
  REGISTERED,
  REGISTERED_LABELS,
  ROLE_LABELS,
  ROLES,
  shortId,
  SORTS,
  STATUS_FILTERS,
  STATUS_LABELS,
  todayInShop,
} from '../../utils/adminUsers.ts';
import { formatDate, formatDateTime } from '../../utils/orderStatus.ts';
import { timeAgo } from '../../utils/relativeTime.ts';

interface Page {
  users: AdminUser[];
  total: number;
  pages: number;
}

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The part of `text` that matches the search, marked. */
function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim().replace(/^#/, '');
  if (!q || !text) return <>{text}</>;
  const at = text.toLowerCase().indexOf(q.toLowerCase());
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="usr-mark">{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}

// /admin/users: every account in the shop, to find one and block, unblock or remove it.
// Search, filters, sorting and paging live in the URL, so a link (or Back) shows the same list.
export default function AdminUsersPage() {
  const { notify } = useShop();
  const [params, setParams] = useSearchParams();
  const status = oneOf(STATUS_FILTERS, params.get('status'), 'all');
  const role = oneOf(['all', ...ROLES] as const, params.get('role'), 'all');
  const registered = oneOf(REGISTERED, params.get('registered'), 'all');
  const from = isDay(params.get('from')) ? (params.get('from') as string) : '';
  const to = isDay(params.get('to')) ? (params.get('to') as string) : '';
  const lastLogin = oneOf(LAST_LOGINS, params.get('lastLogin'), 'all');
  const sort = oneOf(
    SORTS.map((s) => s.value),
    params.get('sort'),
    DEFAULT_SORT,
  );
  const [sortBy, sortOrder] = sort.split(':') as [AdminUserSortBy, AdminUserSortOrder];
  const limit = (PAGE_SIZES as readonly number[]).includes(Number(params.get('limit'))) ? Number(params.get('limit')) : DEFAULT_PAGE_SIZE;
  const query = (params.get('search') ?? '').slice(0, 100);
  const page = Math.max(1, Math.floor(Number(params.get('page'))) || 1);
  // A custom range waits for both days, and for them to be in order.
  const rangeProblem =
    registered === 'custom' && (!from || !to) ? 'Pick both days.' : registered === 'custom' && from > to ? 'The first day must be on or before the last day.' : '';

  const [data, setData] = useState<Page | null>(null);
  const [stats, setStats] = useState<AdminUserStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(query);
  const [showFilters, setShowFilters] = useState(false);
  const [change, setChange] = useState<StatusChange | null>(null);
  const request = useRef(0);

  const update = useCallback(
    (next: Record<string, string | number | null>) => {
      setParams(
        (old) => {
          const p = new URLSearchParams(old);
          for (const [k, v] of Object.entries(next)) {
            const isDefault =
              v === null || v === '' || v === 'all' || (k === 'page' && v === 1) || (k === 'sort' && v === DEFAULT_SORT) || (k === 'limit' && v === DEFAULT_PAGE_SIZE);
            if (isDefault) p.delete(k);
            else p.set(k, String(v));
          }
          if (p.get('registered') !== 'custom') {
            p.delete('from');
            p.delete('to');
          }
          // Any other change starts again from page 1.
          if (!('page' in next)) p.delete('page');
          return p;
        },
        { replace: !('page' in next) },
      );
    },
    [setParams],
  );

  const loadStats = useCallback(async () => {
    try {
      const res = await adminUserApi.stats();
      setStats(res.stats);
    } catch {
      // The list shows its own error; the cards keep their last numbers.
    }
  }, []);

  const load = useCallback(async () => {
    if (rangeProblem) return;
    const mine = ++request.current;
    setLoading(true);
    setError('');
    try {
      const res = await adminUserApi.list({
        search: query || undefined,
        status,
        role,
        registered,
        from: registered === 'custom' ? from : undefined,
        to: registered === 'custom' ? to : undefined,
        lastLogin,
        sortBy,
        sortOrder,
        page,
        limit,
      });
      if (mine !== request.current) return;
      setData({ users: res.users, total: res.total, pages: res.pages });
      if (page > 1 && page > res.pages) update({ page: Math.max(1, res.pages) });
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [rangeProblem, query, status, role, registered, from, to, lastLogin, sortBy, sortOrder, page, limit, update]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    loadStats();
  }, [loadStats]);

  // Typing searches after a short pause (the server does the searching).
  useEffect(() => {
    if (search.trim() === query) return;
    const timer = window.setTimeout(() => update({ search: search.trim() }), 400);
    return () => window.clearTimeout(timer);
  }, [search, query, update]);

  // Back / a link with another search: the box follows the URL.
  useEffect(() => {
    setSearch((s) => (s.trim() === query ? s : query));
  }, [query]);

  const refresh = () => {
    load();
    loadStats();
  };

  const filterCount = [role !== 'all', registered !== 'all', lastLogin !== 'all'].filter(Boolean).length;
  const filtered = status !== 'all' || filterCount > 0 || Boolean(query);
  const reset = () => {
    setSearch('');
    update({ search: '', status: 'all', role: 'all', registered: 'all', lastLogin: 'all' });
  };

  const sortHeader = (by: AdminUserSortBy, label: string) => {
    const active = sortBy === by;
    const nextOrder = active ? (sortOrder === 'asc' ? 'desc' : 'asc') : FIRST_ORDER[by];
    const Icon = !active ? ArrowUpDown : sortOrder === 'asc' ? ArrowUp : ArrowDown;
    return (
      <th aria-sort={active ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" className={`usr-sort ${active ? 'is-active' : ''}`} onClick={() => update({ sort: `${by}:${nextOrder}` })}>
          {label} <Icon size={13} aria-hidden="true" />
        </button>
      </th>
    );
  };

  const copyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      notify(`User ID ${id} copied.`, { title: 'Copied', variant: 'success' });
    } catch {
      notify(id, { title: 'User ID', variant: 'info' });
    }
  };

  const onStatusChanged = (user: AdminUser, numbers: AdminUserStats) => {
    setStats(numbers);
    setData((d) => d && { ...d, users: d.users.map((u) => (u.id === user.id ? { ...u, status: user.status } : u)) });
    // Under a status filter the row may no longer belong in the list.
    if (status !== 'all') load();
  };

  const onRemoved = (numbers: AdminUserStats) => {
    setStats(numbers);
    load();
  };

  const first = data && data.total ? (page - 1) * limit + 1 : 0;
  const last = data ? Math.min(data.total, (page - 1) * limit + data.users.length) : 0;
  const counts: Record<string, number | undefined> = { all: stats?.total, active: stats?.active, blocked: stats?.blocked };

  return (
    <AccountPanel
      title="Users"
      description="Every account in the shop: customers, sellers and admins. Blocking an account signs it out everywhere and stops it from signing in."
      action={
        <button type="button" className="btn btn--ghost btn--sm" onClick={refresh} disabled={loading}>
          <RefreshCw size={15} className={loading ? 'spin' : undefined} aria-hidden="true" /> Refresh
        </button>
      }
      className="usr-page"
    >
      <div className="dash-stats usr-stats">
        <StatisticsCard
          title="Total users"
          value={stats?.total ?? 0}
          icon={Users}
          tone="primary"
          hint={stats ? `${count(stats.byRole.customer, 'customer')} · ${count(stats.byRole.seller, 'seller')} · ${count(stats.byRole.admin, 'admin')}` : undefined}
          loading={!stats}
        />
        <StatisticsCard title="Active" value={stats?.active ?? 0} icon={UserCheck} tone="success" hint="Can sign in and shop" loading={!stats} />
        <StatisticsCard title="Blocked" value={stats?.blocked ?? 0} icon={UserX} tone="accent" hint="Can’t sign in" loading={!stats} />
        <StatisticsCard title="New users" value={stats?.newLast30Days ?? 0} icon={UserPlus} tone="info" hint="Signed up in the last 30 days" loading={!stats} />
      </div>

      <div className="usr-toolbar">
        <div className="admin-filters" role="tablist" aria-label="Filter by account status">
          {STATUS_FILTERS.map((s) => (
            <button key={s} type="button" role="tab" aria-selected={status === s} className={status === s ? 'is-active' : ''} onClick={() => update({ status: s })}>
              {s === 'all' ? 'All' : STATUS_LABELS[s]}
              <span>{counts[s] ?? 0}</span>
            </button>
          ))}
        </div>

        <div className="usr-toolbar__row">
          <form className="seller-search usr-search" role="search" onSubmit={(e) => (e.preventDefault(), update({ search: search.trim() }))}>
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              placeholder="Search by name, email, full phone number or user ID"
              aria-label="Search users by name, email, phone or user ID"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              maxLength={100}
            />
            {search && (
              <button type="button" className="seller-search__clear" aria-label="Clear search" onClick={() => (setSearch(''), update({ search: '' }))}>
                <X size={15} />
              </button>
            )}
          </form>
          <label className="usr-select">
            <span className="sr-only">Sort by</span>
            <ArrowUpDown size={15} aria-hidden="true" />
            <select value={sort} onChange={(e) => update({ sort: e.target.value })} aria-label="Sort users">
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={`btn btn--ghost usr-filter-toggle ${showFilters || filterCount ? 'is-on' : ''}`}
            aria-expanded={showFilters}
            aria-controls="usr-filters"
            onClick={() => setShowFilters((v) => !v)}
          >
            <SlidersHorizontal size={15} aria-hidden="true" /> Filters
            {filterCount > 0 && <span className="usr-filter-toggle__count">{filterCount}</span>}
          </button>
        </div>

        {(showFilters || filterCount > 0) && (
          <div className="usr-filters" id="usr-filters">
            <Field label="Role">
              <select value={role} onChange={(e) => update({ role: e.target.value })}>
                <option value="all">All roles</option>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Registered">
              <select value={registered} onChange={(e) => update({ registered: e.target.value })}>
                {REGISTERED.map((r) => (
                  <option key={r} value={r}>
                    {REGISTERED_LABELS[r]}
                  </option>
                ))}
              </select>
            </Field>
            {registered === 'custom' && (
              <div className="usr-range">
                <Field label="From">
                  <input type="date" value={from} max={to || todayInShop()} onChange={(e) => update({ registered: 'custom', from: e.target.value, to })} />
                </Field>
                <Field label="To">
                  <input type="date" value={to} min={from || undefined} max={todayInShop()} onChange={(e) => update({ registered: 'custom', from, to: e.target.value })} />
                </Field>
                {rangeProblem && <span className="field__error usr-range__error">{rangeProblem}</span>}
              </div>
            )}
            <Field label="Last login">
              <select value={lastLogin} onChange={(e) => update({ lastLogin: e.target.value })}>
                {LAST_LOGINS.map((l) => (
                  <option key={l} value={l}>
                    {LAST_LOGIN_LABELS[l]}
                  </option>
                ))}
              </select>
            </Field>
            <button type="button" className="btn btn--ghost btn--sm usr-filters__reset" onClick={reset} disabled={!filtered}>
              <RotateCcw size={14} aria-hidden="true" /> Reset filters
            </button>
          </div>
        )}
      </div>

      {error && !data ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load the users"
          action={
            <button type="button" className="btn btn--ghost" onClick={refresh}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <UsersSkeleton rows={Math.min(limit, 6)} />
      ) : data.users.length === 0 ? (
        <EmptyState
          icon={<Users size={26} />}
          title={filtered ? 'No users match' : 'No users yet'}
          action={
            filtered ? (
              <button type="button" className="btn btn--ghost" onClick={reset}>
                Reset filters
              </button>
            ) : undefined
          }
        >
          {filtered ? (query ? `Nothing matches “${query}” with these filters.` : 'Try another status, role or date.') : 'Accounts appear here as people sign up.'}
        </EmptyState>
      ) : (
        <>
          {error && (
            <p className="usr-note" role="alert">
              <AlertCircle size={16} aria-hidden="true" /> {error}
            </p>
          )}
          <div className="usr-summary">
            <p aria-live="polite">
              {filtered ? (
                <>
                  <strong>{data.total}</strong> matching {data.total === 1 ? 'user' : 'users'} · showing {first}–{last}
                </>
              ) : (
                <>
                  Showing {first}–{last} of <strong>{data.total}</strong> {data.total === 1 ? 'user' : 'users'}
                </>
              )}
            </p>
            <label className="usr-per-page">
              Rows per page
              <select value={limit} onChange={(e) => update({ limit: Number(e.target.value) })}>
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className={`admin-table-wrap ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
            <table className="admin-table usr-table">
              <thead>
                <tr>
                  {sortHeader('name', 'User')}
                  <th>Phone</th>
                  <th>Role</th>
                  {sortHeader('createdAt', 'Registered')}
                  <th>Status</th>
                  {sortHeader('lastLoginAt', 'Last login')}
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {data.users.map((u) => (
                  <tr key={u.id} className={u.status === 'blocked' ? 'is-blocked' : ''}>
                    <td data-label="User">
                      <Link to={`/admin/users/${u.id}`} className="usr-who">
                        <Avatar user={u} size={36} />
                        <span className="usr-who__text">
                          <strong>
                            <span>
                              <Highlight text={u.name} query={query} />
                            </span>
                            {u.isEmailVerified && <BadgeCheck size={14} className="usr-verified" aria-label="Email verified" />}
                          </strong>
                          <small title={u.email}>
                            <Highlight text={u.email} query={query} />
                          </small>
                        </span>
                      </Link>
                      <button type="button" className="usr-id" title={`User ID ${u.id}: click to copy`} aria-label={`Copy user ID ${u.id}`} onClick={() => copyId(u.id)}>
                        #<Highlight text={shortId(u.id)} query={query.toUpperCase()} />
                        <Copy size={11} aria-hidden="true" />
                      </button>
                    </td>
                    <td data-label="Phone">{u.phone ? <Highlight text={u.phone} query={query} /> : <span className="usr-none">Not added</span>}</td>
                    <td data-label="Role">
                      <span className={`usr-role usr-role--${u.role}`}>
                        {u.role === 'admin' && <ShieldCheck size={12} aria-hidden="true" />}
                        {ROLE_LABELS[u.role]}
                      </span>
                      {u.shopName && <small className="usr-shop">{u.shopName}</small>}
                    </td>
                    <td data-label="Registered">
                      <time dateTime={u.createdAt} title={formatDateTime(u.createdAt)}>
                        {formatDate(u.createdAt)}
                      </time>
                    </td>
                    <td data-label="Status">
                      <UserStatusBadge status={u.status} />
                    </td>
                    <td data-label="Last login">
                      {u.lastLoginAt ? (
                        <time dateTime={u.lastLoginAt} title={formatDateTime(u.lastLoginAt)}>
                          {timeAgo(u.lastLoginAt)}
                        </time>
                      ) : (
                        <span className="usr-none">Never</span>
                      )}
                    </td>
                    <td className="admin-table__actions" data-label="">
                      <div className="usr-actions">
                        <Link to={`/admin/users/${u.id}`} className="btn btn--ghost btn--sm" aria-label={`View ${u.name}`}>
                          <Eye size={14} aria-hidden="true" /> View
                        </Link>
                        {u.role === 'admin' ? (
                          <span className="usr-protected" title="Admin accounts can’t be blocked here">
                            <ShieldCheck size={14} aria-hidden="true" /> Protected
                          </span>
                        ) : u.status === 'active' ? (
                          <button type="button" className="btn btn--danger btn--sm" onClick={() => setChange({ user: u, action: 'block' })} aria-label={`Block ${u.name}`}>
                            <Ban size={14} aria-hidden="true" /> Block
                          </button>
                        ) : (
                          <button type="button" className="btn btn--primary btn--sm" onClick={() => setChange({ user: u, action: 'unblock' })} aria-label={`Unblock ${u.name}`}>
                            <UserCheck size={14} aria-hidden="true" /> Unblock
                          </button>
                        )}
                        {u.role !== 'admin' && (
                          <button type="button" className="btn btn--ghost btn--sm usr-remove" onClick={() => setChange({ user: u, action: 'remove' })} aria-label={`Remove ${u.name}`}>
                            <Trash2 size={14} aria-hidden="true" /> Remove
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} pages={data.pages} disabled={loading} onPage={(p) => update({ page: p })} />
        </>
      )}

      <UserStatusDialog change={change} onClose={() => setChange(null)} onDone={onStatusChanged} onRemoved={onRemoved} />
    </AccountPanel>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="usr-field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function UsersSkeleton({ rows }: { rows: number }) {
  return (
    <div className="usr-skeleton" aria-busy="true" aria-label="Loading users">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="usr-skeleton__row">
          <span className="skeleton" style={{ width: 36, height: 36, borderRadius: '50%' }} />
          <span className="usr-skeleton__text">
            <span className="skeleton" style={{ width: '40%', height: 13, borderRadius: 6 }} />
            <span className="skeleton" style={{ width: '60%', height: 11, borderRadius: 6 }} />
          </span>
          <span className="skeleton" style={{ width: 70, height: 22, borderRadius: 999 }} />
          <span className="skeleton" style={{ width: 80, height: 30, borderRadius: 8 }} />
        </div>
      ))}
    </div>
  );
}
