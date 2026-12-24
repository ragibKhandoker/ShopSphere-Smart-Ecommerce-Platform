import {
  AlertCircle,
  ArrowLeft,
  Ban,
  BadgeCheck,
  Copy,
  History,
  MailWarning,
  MonitorSmartphone,
  Package,
  ScrollText,
  ShieldCheck,
  ShoppingBag,
  Star,
  Store,
  Trash2,
  UserCheck,
  UserX,
  Wallet,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { adminUserApi } from '../../api/adminUserApi.ts';
import { ApiError } from '../../api/client.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import Avatar from '../../components/account/Avatar.tsx';
import UserStatusBadge from '../../components/admin/UserStatusBadge.tsx';
import UserStatusDialog, { type StatusChange } from '../../components/admin/UserStatusDialog.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminUserDetail } from '../../types/adminUser.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { ROLE_LABELS } from '../../utils/adminUsers.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDate, formatDateTime } from '../../utils/orderStatus.ts';
import { timeAgo } from '../../utils/relativeTime.ts';

const ORDER_LABELS: Record<string, string> = { placed: 'Placed', shipped: 'Shipped', delivered: 'Delivered', cancelled: 'Cancelled' };
const SELLER_LABELS: Record<string, string> = { pending: 'Waiting for approval', approved: 'Approved', rejected: 'Rejected' };

// /admin/users/:id: one account: who it is, its standing, what it has done in the shop, and every block / unblock.
// Only what the database holds is shown; nothing is estimated.
export default function AdminUserDetailsPage() {
  const { id = '' } = useParams();
  const { notify } = useShop();
  const navigate = useNavigate();
  const [user, setUser] = useState<AdminUserDetail | null>(null);
  const [error, setError] = useState<{ message: string; missing: boolean } | null>(null);
  const [change, setChange] = useState<StatusChange | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await adminUserApi.get(id);
      setUser(res.user);
    } catch (err) {
      setError({ message: readApiError(err).message, missing: err instanceof ApiError && err.status === 404 });
    }
  }, [id]);

  useEffect(() => {
    setUser(null);
    load();
  }, [load]);

  const back = (
    <Link to="/admin/users" className="btn btn--ghost btn--sm">
      <ArrowLeft size={15} aria-hidden="true" /> All users
    </Link>
  );

  if (error && !user) {
    return (
      <AccountPanel title="User details" action={back} className="usr-page">
        <EmptyState
          icon={<AlertCircle size={26} />}
          title={error.missing ? 'User not found' : 'Couldn’t load this user'}
          action={
            error.missing ? (
              <Link to="/admin/users" className="btn btn--primary">
                Back to users
              </Link>
            ) : (
              <button type="button" className="btn btn--ghost" onClick={load}>
                Try again
              </button>
            )
          }
        >
          {error.missing ? 'The account may have been deleted, or the link is wrong.' : error.message}
        </EmptyState>
      </AccountPanel>
    );
  }

  if (!user) {
    return (
      <AccountPanel title="User details" action={back} className="usr-page">
        <div className="usr-detail-skeleton" aria-busy="true" aria-label="Loading the user">
          <span className="skeleton" style={{ width: 72, height: 72, borderRadius: '50%' }} />
          <span className="skeleton" style={{ width: '40%', height: 22, borderRadius: 8 }} />
          <span className="skeleton" style={{ width: '100%', height: 120, borderRadius: 12 }} />
          <span className="skeleton" style={{ width: '100%', height: 120, borderRadius: 12 }} />
        </div>
      </AccountPanel>
    );
  }

  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(user.id);
      notify(`User ID ${user.id} copied.`, { title: 'Copied', variant: 'success' });
    } catch {
      notify(user.id, { title: 'User ID', variant: 'info' });
    }
  };

  const blocked = user.status === 'blocked';
  const why = user.role === 'admin' ? 'Admin accounts can’t be blocked or unblocked here.' : 'You can’t change the status of your own account.';

  return (
    <AccountPanel title="User details" action={back} className="usr-page">
      <div className={`usr-hero ${blocked ? 'is-blocked' : ''}`}>
        <Avatar user={user} size={72} />
        <div className="usr-hero__text">
          <h3>
            {user.name}
            {user.isEmailVerified && <BadgeCheck size={18} className="usr-verified" aria-label="Email verified" />}
          </h3>
          <p>{user.email}</p>
          <div className="usr-hero__tags">
            <UserStatusBadge status={user.status} />
            <span className={`usr-role usr-role--${user.role}`}>
              {user.role === 'admin' && <ShieldCheck size={12} aria-hidden="true" />}
              {ROLE_LABELS[user.role]}
            </span>
          </div>
        </div>
        <div className="usr-hero__actions">
          <Link to={`/admin/audit-logs?user=${user.id}`} className="btn btn--ghost">
            <ScrollText size={16} aria-hidden="true" /> Audit log
          </Link>
          {user.canChangeStatus && (
            <button type="button" className="btn btn--ghost usr-remove" onClick={() => setChange({ user, action: 'remove' })}>
              <Trash2 size={16} aria-hidden="true" /> Remove user
            </button>
          )}
          {user.canChangeStatus ? (
            blocked ? (
              <button type="button" className="btn btn--primary" onClick={() => setChange({ user, action: 'unblock' })}>
                <UserCheck size={16} aria-hidden="true" /> Unblock user
              </button>
            ) : (
              <button type="button" className="btn btn--danger" onClick={() => setChange({ user, action: 'block' })}>
                <Ban size={16} aria-hidden="true" /> Block user
              </button>
            )
          ) : (
            <span className="usr-protected">
              <ShieldCheck size={15} aria-hidden="true" /> {why}
            </span>
          )}
        </div>
      </div>

      {user.block && (
        <div className="usr-block-note" role="status">
          <UserX size={18} aria-hidden="true" />
          <div>
            <strong>
              Blocked{user.block.at ? ` on ${formatDateTime(user.block.at)}` : ''}
              {user.block.by ? ` by ${user.block.by.name}` : ''}
            </strong>
            <p>{user.block.reason ? `Reason: “${user.block.reason}”` : 'No reason was given.'}</p>
            <p>The user can’t sign in or use their account until they’re unblocked.</p>
          </div>
        </div>
      )}

      <div className="usr-activity">
        <Metric icon={Package} label="Orders" value={user.activity.orders} />
        <Metric icon={Wallet} label="Total spent" value={formatPrice(user.activity.spent)} hint="Orders not cancelled" />
        <Metric icon={Star} label="Reviews" value={user.activity.reviews} />
        <Metric icon={MonitorSmartphone} label="Signed-in devices" value={user.activity.activeSessions} />
      </div>

      <div className="usr-sections">
        <Section title="Personal information">
          <dl>
          <Row label="Full name">{user.name}</Row>
          <Row label="Email">{user.email}</Row>
          <Row label="Phone">{user.phone || <span className="usr-none">Not added</span>}</Row>
          <Row label="User ID">
            <button type="button" className="usr-id usr-id--full" onClick={copyId} title="Copy">
              {user.id} <Copy size={12} aria-hidden="true" />
            </button>
          </Row>
          </dl>
        </Section>

        <Section title="Account">
          <dl>
          <Row label="Role">{ROLE_LABELS[user.role]}</Row>
          <Row label="Status">
            <UserStatusBadge status={user.status} />
          </Row>
          <Row label="Email">
            {user.isEmailVerified ? (
              <span className="usr-ok">
                <BadgeCheck size={14} aria-hidden="true" /> Verified
              </span>
            ) : (
              <span className="usr-warn">
                <MailWarning size={14} aria-hidden="true" /> Not verified
              </span>
            )}
          </Row>
          <Row label="Registered">
            <time dateTime={user.createdAt}>{formatDateTime(user.createdAt)}</time>
          </Row>
          <Row label="Last login">
            {user.lastLoginAt ? (
              <time dateTime={user.lastLoginAt} title={formatDateTime(user.lastLoginAt)}>
                {formatDateTime(user.lastLoginAt)} · {timeAgo(user.lastLoginAt)}
              </time>
            ) : (
              <span className="usr-none">Never signed in</span>
            )}
          </Row>
          {user.seller && (
            <Row label="Shop">
              <span className="usr-shop-row">
                <Store size={14} aria-hidden="true" />
                {user.seller.status === 'approved' && user.seller.slug ? (
                  <Link to={`/store/${user.seller.slug}`}>{user.seller.shopName}</Link>
                ) : (
                  user.seller.shopName
                )}
                <small>{SELLER_LABELS[user.seller.status] ?? user.seller.status}</small>
              </span>
            </Row>
          )}
          </dl>
        </Section>
      </div>

      <div className="usr-sections">
        <Section title="Recent orders" icon={ShoppingBag}>
          {user.activity.recentOrders.length === 0 ? (
            <p className="usr-empty">No orders yet.</p>
          ) : (
            <ul className="usr-list">
              {user.activity.recentOrders.map((o) => (
                <li key={o.id}>
                  <Link to={`/admin/orders?order=${o.id}`} className="admin-table__order">
                    #{o.orderNumber}
                  </Link>
                  <span className={`usr-order-status usr-order-status--${o.status}`}>{ORDER_LABELS[o.status] ?? o.status}</span>
                  <span className="usr-list__meta">{formatDate(o.createdAt)}</span>
                  <strong>{formatPrice(o.total)}</strong>
                </li>
              ))}
            </ul>
          )}
          {user.activity.orders > user.activity.recentOrders.length && (
            <p className="usr-empty">
              Showing the latest {user.activity.recentOrders.length} of {user.activity.orders} orders.
            </p>
          )}
        </Section>

        <Section title="Block history" icon={History}>
          {user.history.length === 0 ? (
            <p className="usr-empty">This account has never been blocked.</p>
          ) : (
            <ol className="usr-timeline">
              {user.history.map((h) => (
                <li key={h.id} className={`usr-timeline__item usr-timeline__item--${h.action}`}>
                  <strong>{h.action === 'block' ? 'Blocked' : 'Unblocked'}</strong>
                  <span>
                    {h.admin ? `by ${h.admin.name}` : 'by a deleted admin'} · <time dateTime={h.createdAt}>{formatDateTime(h.createdAt)}</time>
                  </span>
                  {h.reason && <p>“{h.reason}”</p>}
                </li>
              ))}
            </ol>
          )}
        </Section>
      </div>

      <UserStatusDialog change={change} onClose={() => setChange(null)} onDone={(next) => setUser(next)} onRemoved={() => navigate('/admin/users', { replace: true })} />
    </AccountPanel>
  );
}

function Metric({ icon: Icon, label, value, hint }: { icon: typeof Package; label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="usr-metric">
      <Icon size={18} aria-hidden="true" />
      <span>{label}</span>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}

function Section({ title, icon: Icon, children }: { title: string; icon?: typeof Package; children: ReactNode }) {
  return (
    <section className="usr-section">
      <h4>
        {Icon && <Icon size={16} aria-hidden="true" />}
        {title}
      </h4>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="usr-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
