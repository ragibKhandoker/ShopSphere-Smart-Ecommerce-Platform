// Loaded before every test file (`--import` in `npm test`).
//
// Keeps everything the tests write (in-memory MongoDB data, uploads, the MongoDB program) next to the
// project instead of in the system temp folder, which on Windows is always on drive C. A stopped test
// run can leave about 200 MB behind, so old leftovers are removed when the next run starts.

import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const TEMP_DIR = path.resolve(import.meta.dirname, '../../.tmp');
const BINARY_DIR = path.resolve(import.meta.dirname, '../node_modules/.cache/mongodb-memory-server');
const LEFTOVER = /^(mongo-mem|shopsphere)-/;
const ONE_HOUR = 60 * 60 * 1000;

fs.mkdirSync(TEMP_DIR, { recursive: true });

// os.tmpdir() reads TEMP / TMP on Windows and TMPDIR elsewhere
Object.assign(process.env, { TEMP: TEMP_DIR, TMP: TEMP_DIR, TMPDIR: TEMP_DIR });
process.env.MONGOMS_DOWNLOAD_DIR ??= BINARY_DIR;

for (const name of fs.readdirSync(TEMP_DIR).filter((entry) => LEFTOVER.test(entry))) {
  const folder = path.join(TEMP_DIR, name);
  try {
    // A recent folder may belong to a test run that is still going
    if (Date.now() - fs.statSync(folder).mtimeMs > ONE_HOUR) fs.rmSync(folder, { recursive: true, force: true });
  } catch {
    // Still in use: a later run removes it
  }
}

// Every test request comes from 127.0.0.1, so the general API limit (rateLimitMiddleware.ts) would stop a
// test file after a few hundred calls. Tests about the limit itself set a low value of their own.
process.env.RATE_LIMIT_MAX_REQUESTS ??= '1000000';

// Personal data is encrypted with this key (docs/DATA_ENCRYPTION_MIGRATION.md): a new random one for each run.
process.env.DATA_ENCRYPTION_KEY ??= randomBytes(32).toString('base64');
