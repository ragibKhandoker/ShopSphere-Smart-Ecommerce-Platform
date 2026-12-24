// First: catches the browser's install offer even if it comes before React has drawn anything (docs/PWA.md).
import './pwa/install.ts';
// Then error monitoring (docs/MONITORING.md), so it sees anything that goes wrong from here on. Off without
// VITE_SENTRY_DSN.
import { initMonitoring } from './monitoring/sentry.ts';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App.jsx';
import AppErrorBoundary from './components/monitoring/AppErrorBoundary.tsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { CategoryProvider } from './context/CategoryContext.tsx';
import { ChatProvider } from './context/ChatContext.tsx';
import { ConsentProvider } from './context/ConsentContext.tsx';
import { NotificationProvider } from './context/NotificationContext.tsx';
import { OnboardingProvider } from './context/OnboardingContext.tsx';
import { ShopProvider } from './context/ShopContext.tsx';
import { StockNotifyProvider } from './context/StockNotifyContext.tsx';
import { WishlistProvider } from './context/WishlistContext.tsx';
import { ThemeProvider } from './context/ThemeContext.jsx';
import { registerServiceWorker } from './pwa/serviceWorker.ts';
import './styles/index.css';

initMonitoring();

// Offline shell and updates (production builds over HTTPS only).
registerServiceWorker();

// Caught errors are logged by the boundary that caught them (monitoring/errorLogger.ts): not a second time, raw, by React.
createRoot(document.getElementById('root'), { onCaughtError: () => {} }).render(
  <StrictMode>
    <AppErrorBoundary>
      <ConsentProvider>
        <ThemeProvider>
          <BrowserRouter>
            <AuthProvider>
              <ShopProvider>
                <WishlistProvider>
                  <StockNotifyProvider>
                    <NotificationProvider>
                      <ChatProvider>
                        <CategoryProvider>
                          <OnboardingProvider>
                            <App />
                          </OnboardingProvider>
                        </CategoryProvider>
                      </ChatProvider>
                    </NotificationProvider>
                  </StockNotifyProvider>
                </WishlistProvider>
              </ShopProvider>
            </AuthProvider>
          </BrowserRouter>
        </ThemeProvider>
      </ConsentProvider>
    </AppErrorBoundary>
  </StrictMode>,
);
