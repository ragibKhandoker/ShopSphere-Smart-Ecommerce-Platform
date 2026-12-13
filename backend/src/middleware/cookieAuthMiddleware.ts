import type { NextFunction, Request, Response } from 'express';
import { isSameOrigin, isTrustedOrigin } from '../config/cors.ts';
import { fail } from '../utils/apiResponse.ts';

// Guards for the endpoints that act on the refresh-token cookie (/refresh, /logout).
// A cookie is sent by the browser whatever page triggers the request, so these endpoints also
// require proof that the request comes from our own frontend (CSRF protection):
//   1. the "X-Requested-With: XMLHttpRequest" header. Another site can't add a custom header to
//      a cross-site request without a CORS preflight, which only trusted origins pass;
//   2. when the browser sends an Origin header, it must be a trusted or the same origin.
// SameSite on the cookie is a third layer, where the deployment allows it.

const forbidden = (res: Response) =>
  fail(res, 403, 'CSRF_REJECTED', 'This request was blocked for your security.');

export const requireCsrfHeader = (req: Request, res: Response, next: NextFunction) => {
  if (req.get('x-requested-with') !== 'XMLHttpRequest') return forbidden(res);
  const origin = req.get('origin');
  if (origin && !isTrustedOrigin(origin) && !isSameOrigin(req, origin)) return forbidden(res);
  next();
};

/** Responses carrying tokens must never be stored by the browser or a proxy. */
export const noStore = (_req: Request, res: Response, next: NextFunction) => {
  res.set('Cache-Control', 'no-store');
  res.set('Pragma', 'no-cache');
  next();
};
