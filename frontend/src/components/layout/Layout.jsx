import { Suspense, lazy, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Toast from '../common/Toast.jsx';
import CookieBanner from '../consent/CookieBanner.tsx';
import CookiePreferences from '../consent/CookiePreferences.tsx';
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

export default function Layout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { pathname } = useLocation();
  const { step } = useOnboarding();
  const isAuthPage = AUTH_PATHS.includes(pathname.replace(/\/+$/, ''));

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
      <main>
        {/* Pages other than home are loaded on demand; keep header and footer up meanwhile. */}
        {/* A page whose code can't be downloaded (offline) shows the offline screen, not a blank app (docs/PWA.md). */}
        <RouteErrorBoundary resetKey={pathname}>
          <Suspense fallback={<div className="page-loading" aria-busy="true" />}>
            <Outlet />
          </Suspense>
        </RouteErrorBoundary>
      </main>
      {!isAuthPage && <Footer />}
      {/* Extras the page works without: one that crashes is reported and hidden, never takes the page down
          (docs/MONITORING.md). */}
      <ErrorBoundary area="cart drawer" fallback={null}>
        <CartDrawer />
      </ErrorBoundary>
      <Toast />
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
