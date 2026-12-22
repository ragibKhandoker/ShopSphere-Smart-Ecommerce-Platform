import type { NextFunction, Request, Response } from 'express';
import { isMaintenanceMode } from '../services/maintenance/state.ts';
import { fail } from '../utils/apiResponse.ts';

// While a restore replaces collections (docs/DATABASE_MAINTENANCE.md, "Restore"), changes are refused on every server:
// they would go to collections that are about to be replaced and be lost. Reading goes on. Exceptions: the
// maintenance endpoints themselves (to follow the restore) and renewing a sign-in (so nobody is signed out meanwhile).
const ALLOWED = /^\/api\/(?:v\d+\/)?(?:admin\/database(?:\/|$)|auth\/refresh$)/;
const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const maintenanceGuard = async (req: Request, res: Response, next: NextFunction) => {
  if (READS.has(req.method) || ALLOWED.test(req.originalUrl.split('?')[0])) return next();
  if (!(await isMaintenanceMode())) return next();
  res.setHeader('Retry-After', '60');
  return fail(res, 503, 'MAINTENANCE_MODE', 'ShopSphere is being updated. Changes are paused for a few minutes; please try again shortly.', { retryAfter: 60 });
};
