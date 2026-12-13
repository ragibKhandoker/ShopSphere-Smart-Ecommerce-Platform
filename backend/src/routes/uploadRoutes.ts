import express, { Router } from 'express';
import { uploadConfig } from '../config/uploadConfig.ts';
import { fail } from '../utils/apiResponse.ts';

// Serves product photos saved on this server (IMAGE_STORAGE_PROVIDER=local, or the local
// fallback) at /api/uploads/products/<file>. Only file names this app generates are served:
// no folders, no dot-files, nothing outside LOCAL_UPLOAD_DIR.
const router = Router();

const NAME_RE = /^\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

const missing = (res: express.Response) => fail(res, 404, 'NOT_FOUND', 'Image not found');

router.use((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return missing(res);
  if (!NAME_RE.test(req.path)) return missing(res);
  // Shown as an image, never run as a page or script, and loadable by the shop on another origin.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  // The folder is read per request so LOCAL_UPLOAD_DIR changes apply after a restart / in tests.
  express.static(uploadConfig().localDir, {
    index: false,
    dotfiles: 'deny',
    redirect: false,
    fallthrough: true,
    // Names are random and never reused, so a photo never changes.
    immutable: true,
    maxAge: '365d',
  })(req, res, () => missing(res));
});

export default router;
