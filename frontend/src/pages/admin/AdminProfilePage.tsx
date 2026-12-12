import {
  AlertCircle,
  Banknote,
  CalendarDays,
  Check,
  ChevronRight,
  ClipboardList,
  KeyRound,
  LayoutDashboard,
  Mail,
  ShieldCheck,
  UserCheck,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { adminApi } from '../../api/adminApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import Avatar from '../../components/account/Avatar.tsx';
import ProfileForm, { memberSinceText } from '../../components/account/ProfileForm.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import type { DashboardStats } from '../../types/dashboard.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatCount } from '../../utils/dashboard.ts';
import { formatPrice } from '../../utils/format.js';

const ACCESS = [
  'See sales, orders and customer figures on the dashboard',
  'Add, edit, archive and delete any product',
  'View every order and update its delivery status',
  'Approve or reject seller applications',
];

interface Tile {
  to: string;
  icon: LucideIcon;
  tone: 'primary' | 'accent' | 'success' | 'danger';
  label: string;
  value: (d: DashboardStats) => string;
  note: string;
}

const TILES: Tile[] = [
  {
    to: '/admin/orders',
    icon: ClipboardList,
    tone: 'accent',
    label: 'Orders',
    value: (d) => formatCount(d.summary.totalOrders.value),
    note: 'Last 30 days',
  },
  {
    to: '/admin/sellers',
    icon: UserCheck,
    tone: 'danger',
    label: 'Sellers',
    value: (d) => formatCount(d.pendingSellers),
    note: 'Waiting for review',
  },
  {
    to: '/admin/dashboard',
    icon: Banknote,
    tone: 'success',
    label: 'Sales',
    value: (d) => formatPrice(d.summary.totalSales.value),
    note: 'Last 30 days',
  },
  {
    to: '/admin/dashboard',
    icon: Users,
    tone: 'primary',
    label: 'Customers',
    value: (d) => formatCount(d.summary.totalCustomers.value),
    note: 'All time',
  },
];

// /admin/profile: the administrator's own page. Who is signed in, the store at a glance, their
// details (with photo) and what the role allows. Shoppers have /account instead.
export default function AdminProfilePage() {
  const { user } = useAuth();
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try {
      setStats(await adminApi.dashboardStats('30d'));
    } catch (err) {
      setError(readApiError(err).message);
    }
  }, []);

  useEffect(() => {
    document.title = 'Admin profile | ShopSphere';
    load();
  }, [load]);

  if (!user) return null;

  return (
    <div className="acc-stack">
      <section className="acc-hero admin-hero">
        <div className="admin-hero__id">
          <Avatar user={user} size={84} />
          <div className="admin-hero__text">
            <span className="admin-hero__badge">
              <ShieldCheck size={14} aria-hidden="true" /> Administrator
            </span>
            <h1>{user.name}</h1>
            <ul className="admin-hero__meta">
              <li>
                <Mail size={15} aria-hidden="true" /> <span>{user.email}</span>
              </li>
              <li>
                <CalendarDays size={15} aria-hidden="true" /> <span>Since {memberSinceText(user)}</span>
              </li>
            </ul>
          </div>
        </div>
        <Link to="/admin/dashboard" className="btn btn--primary">
          <LayoutDashboard size={17} aria-hidden="true" /> Open dashboard
        </Link>
      </section>

      {error ? (
        <div className="form-alert admin-profile__alert" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>Store figures couldn’t be loaded. {error}</span>
          <button type="button" className="acc-link" onClick={load}>
            Try again
          </button>
        </div>
      ) : (
        <div className="acc-stats" aria-busy={!stats}>
          {TILES.map(({ to, icon: Icon, tone, label, value, note }) => (
            <Link key={label} to={to} className="acc-stat">
              <span className={`acc-stat__icon acc-stat__icon--${tone}`} aria-hidden="true">
                <Icon size={20} />
              </span>
              <span className="acc-stat__text">
                <span className="acc-stat__label">{label}</span>
                <strong>{stats ? value(stats) : '–'}</strong>
                <small>{note}</small>
              </span>
            </Link>
          ))}
        </div>
      )}

      <ProfileForm />

      <div className="acc-duo">
        <AccountPanel title="Admin access" description="What this account can do in the store.">
          <ul className="admin-access">
            {ACCESS.map((item) => (
              <li key={item}>
                <Check size={16} strokeWidth={2.5} aria-hidden="true" /> {item}
              </li>
            ))}
          </ul>
        </AccountPanel>

        <AccountPanel title="Keep it secure" description="This account controls the whole store.">
          <Link to="/account/security" className="admin-secure">
            <span className="acc-stat__icon acc-stat__icon--primary" aria-hidden="true">
              <KeyRound size={20} />
            </span>
            <span>
              <strong>Password & signed-in devices</strong>
              <small>Change your password or sign out a device you don’t recognise.</small>
            </span>
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        </AccountPanel>
      </div>
    </div>
  );
}
