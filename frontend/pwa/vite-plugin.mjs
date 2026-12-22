// Builds the app service worker (docs/PWA.md): pwa/sw.js -> dist/sw.js, with the build's own file list and a
// version that changes whenever any of those files does. No PWA library: a few lines here, nothing to keep up to date.
//
// Saved at install (the offline shell): index.html, the entry script with the scripts and styles it loads at
// start, the offline page and the icons. Pages loaded on demand (lazy routes) are saved when first opened.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const PUBLIC_FILES = [
  '/offline.html',
  '/offline.css',
  '/offline.js',
  '/theme-init.js',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/icons/icon-32.png',
  '/icons/icon-192.png',
  '/icons/apple-touch-icon.png',
];

export const pwa = () => ({
  name: 'shopsphere-pwa',
  apply: 'build',
  enforce: 'post',
  generateBundle(_options, bundle) {
    const chunks = Object.values(bundle).filter((f) => f.type === 'chunk');
    const byName = new Map(chunks.map((c) => [c.fileName, c]));
    const shell = new Set();
    // The entry and everything it imports statically, with their styles.
    const visit = (chunk) => {
      if (!chunk || shell.has(`/${chunk.fileName}`)) return;
      shell.add(`/${chunk.fileName}`);
      for (const css of chunk.viteMetadata?.importedCss ?? []) shell.add(`/${css}`);
      for (const file of chunk.imports) visit(byName.get(file));
    };
    for (const chunk of chunks.filter((c) => c.isEntry)) visit(chunk);

    const precache = ['/index.html', ...[...shell].sort(), ...PUBLIC_FILES.filter((f) => existsSync(path.join(ROOT, 'public', f)))];
    const hash = createHash('sha256');
    for (const file of precache) {
      const out = bundle[file.slice(1)];
      if (out) hash.update(file).update(out.type === 'chunk' ? out.code : out.source);
      else if (existsSync(path.join(ROOT, 'public', file))) hash.update(file).update(readFileSync(path.join(ROOT, 'public', file)));
    }
    const template = readFileSync(path.join(ROOT, 'pwa/sw.js'), 'utf8');
    hash.update(template);
    const version = hash.digest('hex').slice(0, 12);

    this.emitFile({
      type: 'asset',
      fileName: 'sw.js',
      source: template.replace('__SW_VERSION__', version).replace('/* __SW_PRECACHE__ */ []', JSON.stringify(precache, null, 2)),
    });
  },
});
