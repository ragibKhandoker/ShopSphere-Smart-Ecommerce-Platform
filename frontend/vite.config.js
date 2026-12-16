import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { headersFor, settingsFrom } from './security-headers.mjs';

// Security headers (docs/SECURITY_HEADERS.md), per path (the Google sign-in frame page has its own):
//   vite preview  the same headers as the live site (vercel.json), so `npm run build && npm run preview` tests the
//                 production build under the real Content-Security-Policy. Reports go to the API through the proxy.
//   vite (dev)    everything but the Content-Security-Policy: Vite's hot reload injects an inline script and
//                 connects to its own WebSocket, which the strict policy rightly refuses.
const securityHeaders = (options) => {
  const use = (dev) => (server) => {
    server.middlewares.use((req, res, next) => {
      for (const [name, value] of Object.entries(headersFor(req.url ?? '/', options))) {
        if (dev && /^(content-security-policy|reporting-endpoints)/i.test(name)) continue;
        res.setHeader(name, value);
      }
      next();
    });
  };
  return { name: 'shopsphere-security-headers', configureServer: use(true), configurePreviewServer: use(false) };
};

export default defineConfig(({ mode }) => {
  const settings = settingsFrom(loadEnv(mode, import.meta.dirname, ''));
  const reportUri = settings.reportUri ?? (settings.apiUrl ? null : '/api/security/csp-report');
  return {
    plugins: [react(), securityHeaders({ ...settings, reportUri, https: false })],
    server: {
      port: 5173,
      // Listen on IPv4 too: on Windows "localhost" resolves to ::1 only, which the
      // Android emulator (adb reverse / 10.0.2.2) cannot reach.
      host: '127.0.0.1',
      // Forward /api calls to the Express backend during development.
      proxy: {
        '/api': 'http://localhost:3000',
        // Live notifications (Socket.IO), WebSocket included.
        '/socket.io': { target: 'http://localhost:3000', ws: true },
      },
    },
  };
});
