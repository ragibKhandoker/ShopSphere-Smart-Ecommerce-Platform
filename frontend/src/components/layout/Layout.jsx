import { Suspense, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { api } from '../../api/client.js';
import useApi from '../../hooks/useApi.js';
import Toast from '../common/Toast.jsx';
import CartDrawer from './CartDrawer.jsx';
import Footer from './Footer.jsx';
import Header from './Header.jsx';
import NavBar from './NavBar.jsx';
import TopBar from './TopBar.jsx';

// Sign-in / register pages show no store header or footer: the card carries the logo and a way back.
const AUTH_PATHS = ['/login', '/register', '/forgot-password'];

export default function Layout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { data: categories } = useApi(() => api.getCategories(), []);
  const cats = categories || [];
  const { pathname } = useLocation();
  const isAuthPage = AUTH_PATHS.includes(pathname.replace(/\/+$/, ''));

  return (
    <div className="app">
      {!isAuthPage && (
        <>
          <TopBar />
          <div className="sticky-head">
            <Header categories={cats} onOpenMenu={() => setMenuOpen(true)} />
            <NavBar categories={cats} menuOpen={menuOpen} onCloseMenu={() => setMenuOpen(false)} />
          </div>
        </>
      )}
      <main>
        {/* Pages other than home are loaded on demand; keep header and footer up meanwhile. */}
        <Suspense fallback={<div className="page-loading" aria-busy="true" />}>
          <Outlet context={{ categories: cats }} />
        </Suspense>
      </main>
      {!isAuthPage && <Footer />}
      <CartDrawer />
      <Toast />
    </div>
  );
}
