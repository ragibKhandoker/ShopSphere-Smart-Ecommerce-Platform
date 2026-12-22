import type { CookieOptions, NextFunction, Request, RequestHandler, Response, Router } from 'express';
import { API_PREFIX, API_VERSIONS, CURRENT_API_VERSION, isSupportedVersion, legacyApiConfig, VERSION_INFO, VERSION_SEGMENT, type ApiVersion } from '../config/apiVersion.ts';
import { authConfig, LEGACY_AUTH_COOKIE_PATH, REFRESH_COOKIE } from '../config/authConfig.ts';
import { deviceTtlMs } from '../services/deviceService.ts';
import { fail } from '../utils/apiResponse.ts';
import { DEVICE_COOKIE, readDeviceTokens, setDeviceCookie } from '../utils/deviceCookie.ts';

// How a request finds its API version (docs/API_VERSIONING.md). Mounted under /api by routes/index.ts:
//
//   /api/v1/...      tagged with the API-Version header, then version 1's routers
//   /api/v2/...      404 UNSUPPORTED_API_VERSION (any version segment this server doesn't have)
//   /api/v1/nothing  404 NOT_FOUND, like any other unknown resource: the version is fine
//   /api/...         the old unversioned paths: the same version 1 routers, so the same middleware, validation,
//                    rate limits and controllers, plus headers that say they are deprecated

/** The first segment of the path under /api: "/v2/products" -> "v2". */
const firstSegment = (req: Request) => req.path.split('/')[1] ?? '';

const deprecation = (date: Date) => `@${Math.floor(date.getTime() / 1000)}`;

/** Before a version's router: which version answered, and whether that version is on its way out. */
export const tagVersion =
  (version: ApiVersion): RequestHandler =>
  (_req, res, next) => {
    res.setHeader('API-Version', version);
    const { status, releasedAt, sunsetAt } = VERSION_INFO[version];
    if (status === 'deprecated') {
      res.setHeader('Deprecation', deprecation(new Date(`${releasedAt}T00:00:00Z`)));
      if (sunsetAt) res.setHeader('Sunset', new Date(`${sunsetAt}T00:00:00Z`).toUTCString());
    }
    next();
  };

/** After every version's router: a version segment that isn't one of ours. */
export const rejectUnsupportedVersion = (req: Request, res: Response, next: NextFunction) => {
  const segment = firstSegment(req);
  if (!VERSION_SEGMENT.test(segment) || isSupportedVersion(segment)) return next();
  return fail(res, 404, 'UNSUPPORTED_API_VERSION', `Unsupported API version. Use ${API_PREFIX}.`, {
    supportedVersions: [...API_VERSIONS],
  });
};

/**
 * The browser keeps the sign-in cookies under the path they were set for. Those set before versioning live under
 * /api/auth and never reach /api/v1/auth, so a request to the old /api/auth/... paths (the app does one, once, when
 * /api/v1/auth/refresh finds no cookie) moves them: the device cookie is set again under the new path, and the
 * refresh cookie is cleared under the old path whenever the endpoint sets or clears it under the new one.
 */
const migrateAuthCookies = (req: Request, res: Response) => {
  const legacy: CookieOptions = { ...authConfig().cookie, path: LEGACY_AUTH_COOKIE_PATH };
  const tokens = readDeviceTokens(req);
  if (tokens.length) {
    setDeviceCookie(res, tokens, deviceTtlMs());
    res.clearCookie(DEVICE_COOKIE, legacy);
  }
  const setCookie = res.cookie.bind(res) as (name: string, value: string, options: CookieOptions) => Response;
  res.cookie = ((name: string, value: string, options: CookieOptions = {}) => {
    setCookie(name, value, options);
    if (name === REFRESH_COOKIE && options.path !== LEGACY_AUTH_COOKIE_PATH) {
      setCookie(name, '', { ...legacy, expires: new Date(1) });
    }
    return res;
  }) as Response['cookie'];
};

/**
 * The unversioned /api/... paths, answered by `router` (the current version's). Kept while clients that still
 * call them may exist; API_LEGACY_ROUTES=off turns them off. Version segments are never theirs.
 */
export const legacyRoutes =
  (router: Router): RequestHandler =>
  (req, res, next) => {
    const { enabled, sunset, deprecatedAt } = legacyApiConfig();
    const segment = firstSegment(req);
    if (!enabled || VERSION_SEGMENT.test(segment)) return next();
    res.setHeader('API-Version', CURRENT_API_VERSION);
    res.setHeader('Deprecation', deprecation(deprecatedAt));
    res.setHeader('Link', `<${API_PREFIX}${req.path}>; rel="successor-version"`);
    if (sunset) res.setHeader('Sunset', sunset.toUTCString());
    if (segment === 'auth') migrateAuthCookies(req, res);
    router(req, res, next);
  };
