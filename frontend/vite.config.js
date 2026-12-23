import { readFileSync } from 'node:fs';
import { sentryVitePlugin } from '@sentry/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';
import { API_PREFIX } from './api-version.mjs';
import { productPreview } from './link-preview.mjs';
import { seoSite } from './seo/config.mjs';
import { apiReader, crawlerPage, robotsReply, sitemapReply } from './seo/server.mjs';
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

// robots.txt, the sitemap and the pages crawlers get (docs/SEO.md), as on Vercel (vercel.json, api/), with the live site's
// own rule: curl -A Googlebot http://localhost:5173/product/<slug>
const seo = (env, apiUrl) => {
  const { rewrites } = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8'));
  const crawlers = new RegExp(`^${rewrites.find((r) => r.destination.startsWith('/api/seo-page')).has[0].value}$`);
  const ask = apiReader(apiUrl);
  const use = (readApp) => (server) => {
    server.middlewares.use(async (req, res, next) => {
      const { pathname, searchParams } = new URL(req.url ?? '/', 'http://localhost');
      const site = seoSite(env, `http://${req.headers.host ?? 'localhost:5173'}`, env.VITE_API_URL ? apiUrl : '');
      const map = pathname.match(/^\/sitemaps\/([a-z0-9-]+)\.xml$/);
      let reply = null;
      try {
        if (pathname === '/robots.txt') reply = robotsReply(site);
        else if (pathname === '/sitemap.xml' || map) reply = await sitemapReply({ site, ask, name: map?.[1] });
        else if (!/^\/(assets|api|socket\.io|@|src|node_modules)|\./.test(pathname) && crawlers.test(req.headers['user-agent'] ?? '')) {
          reply = await crawlerPage({ site, ask, html: await readApp(server, req.url), pathname, params: searchParams });
        }
      } catch (err) {
        return next(err);
      }
      if (!reply) return next();
      res.writeHead(reply.status, Object.fromEntries(reply.headers));
      res.end(await reply.text());
    });
  };
  const file = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  return {
    name: 'shopsphere-seo',
    configureServer: use((server, url) => server.transformIndexHtml(url, file('./index.html'))),
    configurePreviewServer: use(() => file('./dist/index.html')),
    // For robots that read the page as it is: the share picture needs the site's full address.
    transformIndexHtml: () => {
      if (!env.VITE_SITE_URL && !env.VERCEL_PROJECT_PRODUCTION_URL) return [];
      const { image } = seoSite(env, `https://${env.VERCEL_PROJECT_PRODUCTION_URL || 'localhost'}`);
      return [{ tag: 'meta', attrs: { property: 'og:image', content: image }, injectTo: 'head' }];
    },
  };
};

// Error monitoring (docs/MONITORING.md). The release name is baked into the bundle, so reports say which deploy they
// came from, and is the same name the source maps are uploaded under:
//   SENTRY_RELEASE, else shopsphere-web@<VITE_APP_VERSION | Vercel's or GitHub's commit | package.json version>.
const releaseName = (env) => {
  if (env.SENTRY_RELEASE) return env.SENTRY_RELEASE.trim();
  const commit = (env.VERCEL_GIT_COMMIT_SHA || env.GITHUB_SHA || '').slice(0, 12);
  const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));
  return `shopsphere-web@${(env.VITE_APP_VERSION || commit || version).trim()}`;
};

// Source maps go to Sentry from CI builds only (Vercel and GitHub Actions set CI), and only with all three of
// SENTRY_AUTH_TOKEN, SENTRY_ORG and SENTRY_PROJECT: build-time secrets without the VITE_ prefix, so never in the
// bundle. The maps are made "hidden" (no sourceMappingURL comment) and deleted after the upload: the live site
// never serves them. Any other build makes no maps at all.
const sourceMapUpload = (env, release) => {
  const ready = Boolean(env.CI && env.CI !== 'false' && env.SENTRY_AUTH_TOKEN && env.SENTRY_ORG && env.SENTRY_PROJECT);
  if (!ready) return null;
  return sentryVitePlugin({
    authToken: env.SENTRY_AUTH_TOKEN,
    org: env.SENTRY_ORG,
    project: env.SENTRY_PROJECT,
    ...(env.SENTRY_URL && { url: env.SENTRY_URL }),
    release: { name: release, inject: false },
    sourcemaps: { assets: './dist/**', filesToDeleteAfterUpload: ['./dist/**/*.map'] },
    telemetry: false,
  });
};

export default defineConfig(({ mode }) => {
  const env = { ...process.env, ...loadEnv(mode, import.meta.dirname, '') };
  const settings = settingsFrom(env);
  const reportUri = settings.reportUri ?? (settings.apiUrl ? null : `${API_PREFIX}/security/csp-report`);
  const release = releaseName(env);
  const upload = sourceMapUpload(env, release);
  return {
    plugins: [
      react(),
      pwa(),
      securityHeaders({ ...settings, reportUri, https: false }),
      linkPreviews(settings.apiUrl || 'http://localhost:3000'),
      seo(env, settings.apiUrl || 'http://localhost:3000'),
      // Last, so it sees the final files.
      upload,
    ].filter(Boolean),
    define: { __SENTRY_RELEASE__: JSON.stringify(release) },
    build: { sourcemap: upload ? 'hidden' : false },
    server: {
      port: 5173,
      // Listen on IPv4 too: on Windows "localhost" resolves to ::1 only, which the
      // Android emulator (adb reverse / 10.0.2.2) cannot reach.
      host: '127.0.0.1',
      // Forward /api calls (/api/v1/..., and the saved picture URLs /api/uploads/..., /api/users/:id/photo) to the
      // Express backend during development. A RegExp key ("^" first) with the trailing slash: a plain '/api' is a
      // prefix match and would also send the app's own /api-version.mjs module to the backend (404, blank page).
      proxy: {
        '^/api/': 'http://localhost:3000',
        // Live notifications (Socket.IO), WebSocket included.
        '/socket.io': { target: 'http://localhost:3000', ws: true },
      },
    },
  };
});
