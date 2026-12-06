import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { api } from '../../api/client.js';
import useApi from '../../hooks/useApi.js';
import Toast from '../common/Toast.jsx';
import CartDrawer from './CartDrawer.jsx';
import Footer from './Footer.jsx';
import Header from './Header.jsx';
import NavBar from './NavBar.jsx';
import TopBar from './TopBar.jsx';

export default function Layout() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { data: categories } = useApi(() => api.getCategories(), []);
  const cats = categories || [];

  return (
    <div className="app">
      <TopBar />
      <div className="sticky-head">
        <Header categories={cats} onOpenMenu={() => setMenuOpen(true)} />
        <NavBar categories={cats} menuOpen={menuOpen} onCloseMenu={() => setMenuOpen(false)} />
      </div>
      <main>
        <Outlet context={{ categories: cats }} />
      </main>
      <Footer />
      <CartDrawer />
      <Toast />
    </div>
  );
}
