import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import BackToTop from '../common/BackToTop.tsx';
import CookieBanner from '../consent/CookieBanner.tsx';
import CookiePreferences from '../consent/CookiePreferences.tsx';
import ToastViewport from '../toast/ToastViewport.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { toast } from '../../utils/toast.ts';
import ErrorBoundary from '../monitoring/ErrorBoundary.tsx';
import WelcomeModal from '../onboarding/WelcomeModal.tsx';
import InstallBanner from '../pwa/InstallBanner.tsx';
import NetworkStatus from '../pwa/NetworkStatus.tsx';
import RouteErrorBoundary from '../pwa/RouteErrorBoundary.tsx';
import UpdateBanner from '../pwa/UpdateBanner.tsx';
import PolicyUpdateNotice from '../legal/PolicyUpdateNotice.tsx';
import { useOnboarding } from '../../context/OnboardingContext.tsx';
import CartDrawer from './CartDrawer.jsx';
import Footer from './Footer.jsx';
import Header from './Header.jsx';
import NavBar from './NavBar.jsx';
import TopBar from './TopBar.jsx';

// The tour and driver.js are loaded when a tour starts.
const SiteTour = lazy(() => import('../onboarding/SiteTour.tsx'));
// The shopping assistant's chat (docs/AI_TOOL_BASED_ANSWERS.md), loaded after the page.
const AssistantWidget = lazy(() => import('../assistant/AssistantWidget.tsx'));

// Sign-in / register pages show no store header or footer: the card carries the logo and a way back.
const AUTH_PATHS = ['/login', '/register', '/forgot-password', '/restore-account'];
// No back-to-top button where the page is a tool with controls of its own: the chat fills the window, checkout keeps
// its order button in view.
const NO_TO_TOP = /^\/(checkout|account\/messages|seller\/messages)(\/|$)/;

export default function Layout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  // It is a new function after every navigation; the effect below must not run again for that.
  const navigate = useNavigate();
  const go = useRef(navigate);
  go.current = navigate;
  const { step } = useOnboarding();
  const isAuthPage = AUTH_PATHS.includes(pathname.replace(/\/+$/, ''));

  // Signed out by the server. A page that needs an account goes to the sign-in form, which says so itself; anywhere
  // else nothing would. Asked a moment later, when it is clear which of the two it is.
  const { sessionNotice } = useAuth();
  useEffect(() => {
    if (!sessionNotice) return;
    const timer = setTimeout(() => {
      if (AUTH_PATHS.includes(window.location.pathname.replace(/\/+$/, ''))) return;
      toast.warning(sessionNotice === 'revoked' ? 'You were signed out of this device. Sign in again to continue.' : 'Sign in again to continue where you were.', {
        id: 'session',
        title: sessionNotice === 'revoked' ? 'Signed out' : 'Your session has expired',
        action: { label: 'Sign in', onClick: () => go.current('/login', { state: { from: { pathname: window.location.pathname, search: window.location.search } } }) },
      });
    }, 400);
    return () => clearTimeout(timer);
  }, [sessionNotice]);

  return (
    <div className="app">
      {!isAuthPage && (
        <>
          <TopBar />
          <div className="sticky-head">
            <Header onOpenMenu={() => setMenuOpen(true)} />
            <NavBar menuOpen={menuOpen} onCloseMenu={() => setMenuOpen(false)} />
          </div>
        </>
      )}
      {!isAuthPage && (
        <ErrorBoundary area="policy notice" fallback={null}>
          <PolicyUpdateNotice />
        </ErrorBoundary>
      )}
      {/* Focusable by script only: where the keyboard goes on after "Back to top". */}
      <main tabIndex={-1}>
        {/* Pages other than home are loaded on demand; keep header and footer up meanwhile. */}
        {/* A page whose code can't be downloaded (offline) shows the offline screen, not a blank app (docs/PWA.md). */}
        <RouteErrorBoundary resetKey={pathname}>
          <Suspense fallback={<div className="page-loading" aria-busy="true" />}>
            <Outlet />
          </Suspense>
        </RouteErrorBoundary>
      </main>
      {!isAuthPage && (
        <ErrorBoundary area="footer" fallback={null}>
          <Footer />
        </ErrorBoundary>
      )}
      {/* Extras the page works without: one that crashes is reported and hidden, never takes the page down
          (docs/MONITORING.md). */}
      <ErrorBoundary area="cart drawer" fallback={null}>
        <CartDrawer />
      </ErrorBoundary>
      <ErrorBoundary area="messages" fallback={null}>
        <ToastViewport />
      </ErrorBoundary>
      {!isAuthPage && !NO_TO_TOP.test(pathname) && <BackToTop />}
      {!isAuthPage && (
        <ErrorBoundary area="shopping assistant" fallback={null}>
          <Suspense fallback={null}>
            <AssistantWidget />
          </Suspense>
        </ErrorBoundary>
      )}
      <ErrorBoundary area="welcome" fallback={null}>
        <WelcomeModal />
      </ErrorBoundary>
      {step !== null && (
        <ErrorBoundary area="site tour" fallback={null}>
          <Suspense fallback={null}>
            <SiteTour />
          </Suspense>
        </ErrorBoundary>
      )}
      {/* On every page, the sign-in pages too: nothing optional runs before the visitor decides. */}
      <CookieBanner />
      <CookiePreferences />
      {/* Installable app (docs/PWA.md): the connection notice and the update offer everywhere, the app offer on the homepage. */}
      <ErrorBoundary area="app banners" fallback={null}>
        <NetworkStatus />
        <UpdateBanner />
        {pathname === '/' && <InstallBanner />}
      </ErrorBoundary>
    </div>
  );
}
