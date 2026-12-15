import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { CategoryProvider } from './context/CategoryContext.tsx';
import { NotificationProvider } from './context/NotificationContext.tsx';
import { ShopProvider } from './context/ShopContext.tsx';
import { WishlistProvider } from './context/WishlistContext.tsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import './styles/index.css';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ThemeProvider>
      <BrowserRouter>
        <AuthProvider>
          <ShopProvider>
            <WishlistProvider>
              <NotificationProvider>
                <CategoryProvider>
                  <App />
                </CategoryProvider>
              </NotificationProvider>
            </WishlistProvider>
          </ShopProvider>
        </AuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  </StrictMode>,
);
