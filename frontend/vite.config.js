import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { API_PREFIX } from './api-version.mjs';
import { productPreview } from './link-preview.mjs';
import { pwa } from './pwa/vite-plugin.mjs';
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

// What Vercel does for social networks' robots (vercel.json: /product/:id -> api/product-preview.js), with the live
// site's own rule, so link previews can be tested locally: curl -A WhatsApp http://localhost:5173/product/<id>
const linkPreviews = (apiUrl) => {
  const { rewrites } = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'));
  const robots = new RegExp(`^${rewrites.find((r) => r.source === '/product/:id').has[0].value}$`);
  const use = (server) => {
    server.middlewares.use(async (req, res, next) => {
      const id = req.url?.match(/^\/product\/([^/?#]+)/)?.[1];
      if (!id || !robots.test(req.headers['user-agent'] ?? '')) return next();
      const reply = await productPreview(id, apiUrl);
      res.writeHead(reply.status, Object.fromEntries(reply.headers));
      res.end(await reply.text());
    });
  };
  return { name: 'shopsphere-link-previews', configureServer: use, configurePreviewServer: use };
};

export default defineConfig(({ mode }) => {
  const settings = settingsFrom(loadEnv(mode, import.meta.dirname, ''));
  const reportUri = settings.reportUri ?? (settings.apiUrl ? null : `${API_PREFIX}/security/csp-report`);
  return {
    plugins: [react(), pwa(), securityHeaders({ ...settings, reportUri, https: false }), linkPreviews(settings.apiUrl || 'http://localhost:3000')],
    server: {
      port: 5173,
      // Listen on IPv4 too: on Windows "localhost" resolves to ::1 only, which the
      // Android emulator (adb reverse / 10.0.2.2) cannot reach.
      host: '127.0.0.1',
      // Forward /api calls (/api/v1/..., and the saved picture URLs /api/uploads/..., /api/users/:id/photo) to the
      // Express backend during development.
      proxy: {
        '/api': 'http://localhost:3000',
        // Live notifications (Socket.IO), WebSocket included.
        '/socket.io': { target: 'http://localhost:3000', ws: true },
      },
    },
  };
});
