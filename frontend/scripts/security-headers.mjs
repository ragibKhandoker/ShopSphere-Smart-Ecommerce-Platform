// Keeps frontend/vercel.json's security headers the same as frontend/security-headers.mjs.
//
//   npm run headers:write    writes them into vercel.json (commit the result)
//   npm run headers:check    says whether vercel.json is up to date; part of `npm run build`
//
// Settings come from the environment and the .env files of production mode (VITE_API_URL, CSP_REPORT_ONLY,
// CSP_REPORT_URI). For the live site, write with the live API's address:
//   VITE_API_URL=https://your-api.onrender.com CSP_REPORT_ONLY=true npm run headers:write
// headers:check only warns, so a deploy is never stopped by it; CSP_STRICT_CHECK=true makes it fail instead.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadEnv } from 'vite';
import { headerRules, settingsFrom } from '../security-headers.mjs';

const root = path.resolve(import.meta.dirname, '..');
const file = path.join(root, 'vercel.json');
const mode = process.argv[2];
if (mode !== 'write' && mode !== 'check') {
  console.error('Usage: node scripts/security-headers.mjs write|check');
  process.exit(2);
}

const settings = settingsFrom(loadEnv('production', root, ''));
const expected = headerRules({ ...settings, https: true }).map(({ source, headers }) => ({
  source,
  headers: headers.map(([key, value]) => ({ key, value })),
}));
// The rules this script owns: its own sources, and "/(.*)", which earlier versions of vercel.json used.
const owned = new Set(['/(.*)', ...expected.map((r) => r.source)]);
const config = JSON.parse(readFileSync(file, 'utf8'));
const current = (config.headers ?? []).filter((h) => owned.has(h.source));

const say = (text) => console.log(`[security-headers] ${text}`);
if (!settings.apiUrl) {
  say('VITE_API_URL is empty: connect-src allows any *.onrender.com site and no reports are sent.');
  say('For the live site run: VITE_API_URL=https://<your-api> npm run headers:write');
}
say(`mode: ${settings.reportOnly ? 'Report-Only roll-out (CSP_REPORT_ONLY=true)' : 'strict policy enforced (CSP_REPORT_ONLY=false)'}`);

if (mode === 'write') {
  config.headers = [...expected, ...(config.headers ?? []).filter((h) => !owned.has(h.source))];
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  say('vercel.json updated. Commit it.');
} else {
  if (JSON.stringify(current) === JSON.stringify(expected)) say('vercel.json is up to date.');
  else {
    say('vercel.json differs from security-headers.mjs with these settings. Run `npm run headers:write` and commit it.');
    if (process.env.CSP_STRICT_CHECK === 'true') process.exit(1);
  }
}
