import {
  BadgeCheck,
  HandCoins,
  Bot,
  ScanSearch,
  FlaskConical,
  LifeBuoy,
  TrendingUp,
  TrendingUpDown,
  Telescope,
  BarChart3,
  ChartNoAxesCombined,
  ChartScatter,
  Trophy,
  Bell,
  BellRing,
  SlidersHorizontal,
  PackageSearch,
  BookOpenCheck,
  Boxes,
  ClipboardList,
  FolderTree,
  ClipboardCheck,
  ClipboardX,
  Gift,
  History,
  Settings,
  Store,
  UserCheck,
  Heart,
  LayoutDashboard,
  Loader2,
  LogOut,
  MapPin,
  MailCheck,
  Cookie,
  Compass,
  ListChecks,
  DatabaseBackup,
  HardDrive,
  Inbox,
  Scale,
  UserX,
  ScrollText,
  Megaphone,
  Zap,
  MessageSquareText,
  MessageSquareWarning,
  MessagesSquare,
  MessageCircleQuestion,
  NotebookPen,
  Package,
  ShieldAlert,
  ShieldCheck,
  ShieldHalf,
  TicketPercent,
  TriangleAlert,
  UserCog,
  ShieldEllipsis,
  UserRound,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { Suspense, useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import Avatar from '../../components/account/Avatar.tsx';
import RouteErrorBoundary from '../../components/pwa/RouteErrorBoundary.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOnboarding } from '../../context/OnboardingContext.tsx';
import UnreadCount from '../../components/notifications/UnreadCount.tsx';
import InventoryAlertBadge from '../../components/seller/inventory/InventoryAlertBadge.tsx';
import ChatUnreadBadge from '../../components/chat/ChatUnreadBadge.tsx';
import WishlistCount from '../../components/wishlist/WishlistCount.tsx';
import useChatFlagAccess from '../../hooks/useChatFlagAccess.ts';
import useSignOut from '../../hooks/useSignOut.ts';

interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: 'My activity',
    items: [
      { to: '/account', label: 'Overview', icon: LayoutDashboard, end: true },
      { to: '/account/notifications', label: 'Notifications', icon: Bell },
      { to: '/account/messages', label: 'Messages', icon: MessageSquareText },
      { to: '/my-orders', label: 'My orders', icon: Package },
      { to: '/my-cancellations', label: 'My cancellations', icon: ClipboardX },
      { to: '/wishlist', label: 'Wishlist', icon: Heart },
      { to: '/account/stock-notifications', label: 'Stock notifications', icon: BellRing },
      { to: '/account/coupons', label: 'My coupons', icon: TicketPercent },
      { to: '/account/refer-a-friend', label: 'Refer a friend', icon: Gift },
      { to: '/account/questions', label: 'My questions', icon: MessageCircleQuestion },
      { to: '/how-it-works/customer', label: 'Shopping guide', icon: BookOpenCheck },
    ],
  },
  {
    title: 'Account settings',
    items: [
      { to: '/account/profile', label: 'Profile information', icon: UserRound },
      { to: '/account/addresses', label: 'Saved addresses', icon: MapPin },
      { to: '/settings/notifications', label: 'Notification settings', icon: SlidersHorizontal },
      { to: '/account/security', label: 'Password & security', icon: ShieldCheck },
      { to: '/account/privacy', label: 'Privacy & data', icon: DatabaseBackup },
    ],
  },
];

/** Only for admins with an access level (docs/FLAGGED_CHATS.md). */
const FLAGGED_CHATS = '/admin/flagged-chats';

const ADMIN_GROUP: { title: string; items: NavItem[] } = {
  title: 'Store admin',
  items: [
    { to: '/admin/dashboard', label: 'Dashboard', icon: BarChart3 },
    { to: '/admin/products', label: 'Products', icon: PackageSearch },
    { to: '/admin/listing-moderation', label: 'Listing moderation', icon: ShieldAlert },
    { to: '/admin/moderation-center', label: 'AI moderation center', icon: ShieldEllipsis },
    { to: '/admin/price-anomaly', label: 'Price anomalies', icon: TrendingUpDown },
    { to: '/admin/cod-risk', label: 'COD risk', icon: HandCoins },
    { to: '/admin/categories', label: 'Categories', icon: FolderTree },
    { to: '/admin/brands', label: 'Brands', icon: BadgeCheck },
    { to: '/admin/orders', label: 'Manage orders', icon: ClipboardList },
    { to: '/admin/cancellations', label: 'Cancellations', icon: ClipboardX },
    { to: '/admin/product-analytics', label: 'Product analytics', icon: TrendingUp },
    { to: '/admin/users', label: 'Users', icon: Users },
    { to: '/admin/sellers', label: 'Sellers', icon: UserCheck },
    { to: '/admin/questions', label: 'Product Q&A', icon: MessagesSquare },
    { to: '/admin/help-articles', label: 'Help articles', icon: LifeBuoy },
    { to: '/admin/legal-pages', label: 'Legal pages', icon: Scale },
    { to: '/admin/contact-inquiries', label: 'Contact inquiries', icon: Inbox },
    { to: '/admin/assistant', label: 'AI assistant', icon: Bot },
    { to: FLAGGED_CHATS, label: 'Flagged by System', icon: MessageSquareWarning },
    { to: '/admin/search-analytics', label: 'Search analytics', icon: ScanSearch },
    { to: '/admin/assistant-evaluation', label: 'Search evaluation', icon: FlaskConical },
    { to: '/admin/campaigns', label: 'Flash sales', icon: Zap },
    { to: '/admin/coupons', label: 'Coupons', icon: TicketPercent },
    { to: '/admin/referrals', label: 'Referrals', icon: Gift },
    { to: '/admin/messages', label: 'Admin messages', icon: Megaphone },
    { to: '/admin/emails', label: 'Email delivery', icon: MailCheck },
    { to: '/admin/consent', label: 'Cookie consent', icon: Cookie },
    { to: '/admin/account-deletions', label: 'Account deletions', icon: UserX },
    { to: '/admin/audit-logs', label: 'Audit logs', icon: ScrollText },
    { to: '/admin/security', label: 'Security headers', icon: ShieldHalf },
    { to: '/admin/database', label: 'Database maintenance', icon: HardDrive },
  ],
};

// Admins have their own profile page and no shopping sections.
const ADMIN_ACCOUNT_GROUP: { title: string; items: NavItem[] } = {
  title: 'Admin account',
  items: [
    { to: '/admin/profile', label: 'Admin profile', icon: UserCog },
    { to: '/account/notifications', label: 'Notifications', icon: Bell },
    { to: '/account/security', label: 'Password & security', icon: ShieldCheck },
    { to: '/account/privacy', label: 'Privacy & data', icon: DatabaseBackup },
  ],
};

const SELLER_GROUP: { title: string; items: NavItem[] } = {
  title: 'Seller Center',
  items: [
    { to: '/seller', label: 'Shop overview', icon: Store, end: true },
    { to: '/seller/analytics', label: 'Store analytics', icon: ChartNoAxesCombined, end: true },
    { to: '/seller/analytics/advanced', label: 'Advanced analytics', icon: ChartScatter },
    { to: '/seller/analytics/performance', label: 'Product performance', icon: Trophy },
    { to: '/seller/analytics/product-discovery', label: 'Product discovery', icon: Telescope },
    { to: '/seller/products', label: 'My products', icon: Boxes },
    { to: '/seller/inventory-alerts', label: 'Inventory alerts', icon: TriangleAlert },
    { to: '/seller/orders', label: 'Shop orders', icon: ClipboardCheck },
    { to: '/seller/messages', label: 'Customer messages', icon: MessageSquareText },
    { to: '/seller/questions', label: 'Product questions', icon: MessageCircleQuestion },
    { to: '/seller/notifications', label: 'Notifications', icon: Bell },
    { to: '/seller/notes', label: 'Customer notes', icon: NotebookPen },
    { to: '/seller/inventory', label: 'Stock history', icon: History },
    { to: '/seller/shop', label: 'Shop settings', icon: Settings },
    { to: '/how-it-works/seller', label: 'Seller guide', icon: BookOpenCheck },
  ],
};

/** Sellers have one list for what they sell and what they buy, in their Seller Center. */
// Only customer accounts message shops: a seller's messages are the shop's.
// Questions are asked by customers; sellers answer them in Seller Center.
const SELLER_ONLY_ELSEWHERE = ['/account/notifications', '/account/messages', '/account/questions'];
const SELLER_SHOPPING = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => !SELLER_ONLY_ELSEWHERE.includes(i.to)) }));

const ALL_ITEMS = [...NAV_GROUPS, ADMIN_GROUP, ADMIN_ACCOUNT_GROUP, SELLER_GROUP].flatMap((g) => g.items);

// Shell of the signed-in account area: a sidebar of sections and the open section on the right.
// Each section has its own URL (/account/profile, /my-orders, …).
export default function AccountLayout() {
  const { user } = useAuth();
  const onLogout = useSignOut();
  const { pathname } = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const { status } = useOnboarding();
  const chatAccess = useChatFlagAccess();

  // On small screens the sections are a sideways-scrolling tab bar: keep the open one in view.
  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>('a.is-active');
    if (!nav || !active || nav.scrollWidth <= nav.clientWidth) return;
    nav.scrollTo({ left: active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2, behavior: 'smooth' });
  }, [pathname]);

  if (!user) return null;

  // The longest matching link wins, so /seller/products beats /seller.
  const current =
    [...ALL_ITEMS]
      .sort((x, y) => y.to.length - x.to.length)
      .find((i) => (i.end ? pathname === i.to : pathname === i.to || pathname.startsWith(`${i.to}/`))) ?? ALL_ITEMS[0];
  // Pages below a section add one more crumb.
  const subPage = /^\/(my-orders|seller\/orders)\/[^/]+/.test(pathname)
    ? 'Order details'
    : /^\/(seller|admin)\/products\/new$/.test(pathname)
      ? 'Add product'
      : /^\/(seller|admin)\/products\/[^/]+\/edit$/.test(pathname)
        ? 'Edit product'
        : pathname === '/admin/categories/new'
          ? 'Add category'
          : /^\/admin\/categories\/[^/]+\/edit$/.test(pathname)
            ? 'Edit category'
            : pathname === '/admin/brands/new'
              ? 'Add brand'
              : /^\/admin\/brands\/[^/]+\/edit$/.test(pathname)
                ? 'Edit brand'
                : /^\/admin\/users\/[^/]+$/.test(pathname)
                  ? 'User details'
                  : /^\/admin\/flagged-chats\/[^/]+$/.test(pathname)
                    ? 'Review'
                    : '';
  const isAdmin = user.role === 'admin';
  const root = isAdmin ? { to: '/admin/dashboard', label: 'Store admin' } : { to: '/account', label: 'My account' };
  // Sellers see their Seller Center first; they can still shop with the same account.
  const groups =
    isAdmin ? [ADMIN_GROUP, ADMIN_ACCOUNT_GROUP] : user.role === 'seller' ? [SELLER_GROUP, ...SELLER_SHOPPING] : NAV_GROUPS;
  // The site tour, and the setup checklist after it was put away (docs/ONBOARDING.md). Links, so that they work from
  // every page: OnboardingContext acts on them.
  const dashboard = user.role === 'seller' ? '/seller' : '/account';
  const extras: NavItem[] = isAdmin
    ? []
    : [
        { to: `${dashboard}?tour=start`, label: 'Site tour', icon: Compass },
        ...(status && !status.showWidget && !status.setup.isComplete && (status.role === 'seller' || status.startedAt)
          ? [{ to: `${dashboard}?setup=open`, label: 'Setup checklist', icon: ListChecks }]
          : []),
      ];

  return (
    <div className="container acc">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link to="/">Home</Link>
        <span aria-hidden="true">/</span>
        {current.to === '/account' ? (
          <span>My account</span>
        ) : (
          <>
            <Link to={root.to}>{root.label}</Link>
            <span aria-hidden="true">/</span>
            {subPage ? (
              <>
                <Link to={current.to}>{current.label}</Link>
                <span aria-hidden="true">/</span>
                <span>{subPage}</span>
              </>
            ) : (
              <span>{current.label}</span>
            )}
          </>
        )}
      </nav>

      <div className="acc__layout">
        <aside className="acc-side" aria-label="My account">
          <div className="acc-side__user">
            <Avatar user={user} size={48} />
            <div>
              <small>{isAdmin ? 'Administrator' : 'Hello,'}</small>
              <strong title={user.name}>{user.name}</strong>
            </div>
          </div>

          <nav className="acc-side__nav" ref={navRef}>
            {groups.map((group) => (
              <div key={group.title} className="acc-side__group">
                <p className="acc-side__title">{group.title}</p>
                <ul>
                  {group.items.filter((item) => item.to !== FLAGGED_CHATS || chatAccess).map(({ to, label, icon: Icon, end }) => (
                    <li key={to}>
                      <NavLink to={to} end={end} data-tour={`nav:${to}`} className={({ isActive }) => (isActive ? 'is-active' : '')}>
                        <Icon size={18} aria-hidden="true" />
                        <span>{label}</span>
                        {to === '/wishlist' && <WishlistCount className="acc-side__badge" />}
                        {to.endsWith('/notifications') && to !== '/settings/notifications' && <UnreadCount className="acc-side__badge" />}
                        {to === '/seller/inventory-alerts' && <InventoryAlertBadge className="acc-side__badge" />}
                        {to.endsWith('/messages') && <ChatUnreadBadge className="acc-side__badge" />}
                      </NavLink>
                    </li>
                  ))}
                  {group === groups[0] &&
                    extras.map(({ to, label, icon: Icon }) => (
                      <li key={to}>
                        <Link to={to} data-tour={`nav:${to}`}>
                          <Icon size={18} aria-hidden="true" />
                          <span>{label}</span>
                        </Link>
                      </li>
                    ))}
                </ul>
              </div>
            ))}
          </nav>

          <button type="button" className="acc-side__logout" onClick={onLogout}>
            <LogOut size={18} aria-hidden="true" /> Sign out
          </button>
        </aside>

        <div className="acc__main">
          {/* A section that breaks leaves the menu, so the other sections stay in reach. */}
          <RouteErrorBoundary resetKey={pathname} nested>
            <Suspense
              fallback={
                <div className="acc-panel acc-loading" aria-busy="true">
                  <Loader2 size={20} className="spin" /> Loading…
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </RouteErrorBoundary>
        </div>
      </div>
    </div>
  );
}
