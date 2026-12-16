import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { helmetOptions, hstsConfig, hstsHeader, PERMISSIONS_POLICY } from '../config/security.ts';

// Every response of the API, errors and refusals included, gets these (app.js puts them first):
//   Helmet: Content-Security-Policy, X-Content-Type-Options, X-Frame-Options, Referrer-Policy,
//           Cross-Origin-Opener-Policy, Cross-Origin-Resource-Policy and the rest of its defaults
//   Permissions-Policy: camera, microphone, location, payment… off
//   Strict-Transport-Security: in production, and only on HTTPS requests, so http://localhost never gets it
// What each one does: docs/SECURITY_HEADERS.md.

const permissionsPolicy = (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Permissions-Policy', PERMISSIONS_POLICY);
  next();
};

/**
 * HSTS only where it means something: a browser ignores it on plain HTTP anyway, and sending it there would
 * only confuse a check. req.secure is true behind Render's HTTPS proxy thanks to `trust proxy` (app.js).
 */
const strictTransportSecurity = (value: string | null) => (req: Request, res: Response, next: NextFunction) => {
  if (value && req.secure) res.setHeader('Strict-Transport-Security', value);
  next();
};

/** Built when the app starts: the settings are read from the environment then. */
export const securityHeaders = () => [
  helmet(helmetOptions()),
  permissionsPolicy,
  strictTransportSecurity(hstsConfig().enabled ? hstsHeader() : null),
];
