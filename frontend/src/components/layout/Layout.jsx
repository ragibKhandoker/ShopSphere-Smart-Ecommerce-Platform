import { Suspense, lazy, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import Toast from '../common/Toast.jsx';
import CookieBanner from '../consent/CookieBanner.tsx';
import CookiePreferences from '../consent/CookiePreferences.tsx';
import WelcomeModal from '../onboarding/WelcomeModal.tsx';
import InstallBanner from '../pwa/InstallBanner.tsx';
import NetworkStatus from '../pwa/NetworkStatus.tsx';
import RouteErrorBoundary from '../pwa/RouteErrorBoundary.tsx';
import UpdateBanner from '../pwa/UpdateBanner.tsx';
import { useOnboarding } from '../../context/OnboardingContext.tsx';
import CartDrawer from './CartDrawer.jsx';
import Footer from './Footer.jsx';
import Header from './Header.jsx';
import NavBar from './NavBar.jsx';
import TopBar from './TopBar.jsx';

// The tour and driver.js are loaded when a tour starts.
const SiteTour = lazy(() => import('../onboarding/SiteTour.tsx'));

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
      <CartDrawer />
      <Toast />
      <WelcomeModal />
      {step !== null && (
        <Suspense fallback={null}>
          <SiteTour />
        </Suspense>
      )}
      {/* On every page, the sign-in pages too: nothing optional runs before the visitor decides. */}
      <CookieBanner />
      <CookiePreferences />
      {/* Installable app (docs/PWA.md): the connection notice and the update offer everywhere, the app offer on the homepage. */}
      <NetworkStatus />
      <UpdateBanner />
      {pathname === '/' && <InstallBanner />}
    </div>
  );
}
