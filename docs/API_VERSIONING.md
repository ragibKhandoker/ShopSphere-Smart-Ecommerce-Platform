# API versioning

Every ShopSphere API endpoint has a version in its path: **`/api/v1/...`**. This lets the API change later without
breaking the website or any other client. A new version (`/api/v2`) can be added next to v1 when a change can't be
made compatibly, and v1 keeps working as it is.

| Path | What answers |
| --- | --- |
| `/api/v1/...` | Version 1, the current one. Every response carries `API-Version: v1`. |
| `/api/...` (no version) | The old paths from before versioning. They are answered by the same v1 routers and are **deprecated**. |
| `/api/v2/...`, `/api/v99/...` | `404 UNSUPPORTED_API_VERSION`, until such a version exists. |
| `/api/v1/unknown` | `404 NOT_FOUND`. The version exists; only the resource doesn't. |
| `/api/uploads/products/...`, `/api/users/:id/photo` | Saved picture URLs. They have no version and always answer. |
| `/api`, `/api/health` | The front door and the host's health check. They have no version. |

Every endpoint, generated from the routers: [API_ENDPOINTS.md](API_ENDPOINTS.md).

## Where the version is named

The version is named in one place on each side. Nothing else writes `/api/v1` by hand.

| Side | Place | What it holds |
| --- | --- | --- |
| Backend | `backend/src/config/apiVersion.ts` | `API_BASE` (`/api`), `API_VERSIONS` (`['v1']`), `CURRENT_API_VERSION`, `API_PREFIX` (`/api/v1`), `VERSION_INFO` (status, release date, sunset), `legacyApiConfig()` |
| Frontend | `frontend/api-version.mjs` | `API_VERSION`, `API_PREFIX`, and `apiOrigin()`, which cleans `VITE_API_URL` |
| Frontend app | `frontend/src/config/api.ts` | `API_ORIGIN`, `API_BASE_URL` (`<origin>/api/v1`), `LEGACY_API_BASE_URL` |

These paths are built from the config:

- the refresh and device cookie path (`config/authConfig.ts`): `/api/v1/auth`;
- the CSP report address (`config/security.ts`, `frontend/security-headers.mjs`, `vite.config.js`): `/api/v1/security/csp-report`;
- the link-preview call (`frontend/link-preview.mjs`): `/api/v1/products/:id/link-preview`;
- the saved picture paths (`config/uploadConfig.ts`, `controllers/userController.ts`), from `API_BASE`, with no version.

## Backend

`app.js` runs the security middleware first, then mounts one router at `/api`: `routes/index.ts`. That router holds,
in this order:

1. `GET /api` and `GET /api/health`.
2. `assetRoutes.ts`: the saved picture URLs.
3. Each version: `/v1` → `tagVersion('v1')` → `routes/v1/index.ts`.
4. `rejectUnsupportedVersion`: a version segment (`v` and digits) that isn't in `API_VERSIONS`.
5. `legacyRoutes(v1)`: the old unversioned paths. It hands them to the **same v1 router**.

`routes/v1/index.ts` lists every module as `[path, router]` in `V1_MOUNTS`. These are the app's existing routers,
in their old order (product Q&A before products, admin and seller sub-sections first). Controllers, services,
validators and models are unchanged.

`routes/v1/index.ts` also adds:

- `GET /api/v1` and `GET /api/v1/version`;
- `GET /api/v1/health`;
- the campaign price list, for the product modules.

The validation test checks two things: that `app.js` mounts only `routes/index.ts`, and that v1 mounts only
`V1_MOUNTS`. So a new router can't be mounted around the version system.

### GET /api/v1/version

The endpoint is public, and `GET /api/v1` returns the same reply:

```json
{
  "success": true,
  "data": {
    "currentVersion": "v1",
    "requestedVersion": "v1",
    "status": "active",
    "environment": "production",
    "supportedVersions": [
      { "version": "v1", "status": "active", "basePath": "/api/v1", "releasedAt": "2026-12-22T00:00:00.000Z", "sunsetAt": null }
    ],
    "legacy": { "enabled": true, "basePath": "/api", "successorVersion": "v1", "sunsetAt": null }
  }
}
```

`environment` is only ever `production`, `development` or `test`. No other configuration, secret or token is ever
included. `GET /api` returns `{ name, status, currentVersion, basePath, versions }`.

Types: `ApiVersionResponse`, `ApiIndexResponse` and `HealthResponse` in `shared/src/apiVersion.ts`.

### Response headers

Responses keep their existing shape. Version information travels in headers, and CORS exposes these headers to the
frontend.

| Header | On | Example |
| --- | --- | --- |
| `API-Version` | every versioned and legacy response | `v1` |
| `Deprecation` | legacy paths, and any version marked deprecated (RFC 9745) | `@1797897600` (2026-12-22) |
| `Link` | legacy paths | `</api/v1/products>; rel="successor-version"` |
| `Sunset` | legacy paths when `API_LEGACY_SUNSET` is set (RFC 8594) | `Wed, 30 Jun 2027 00:00:00 GMT` |

### Errors

Errors use the existing format: `{ success: false, code, message }`.

```json
{ "success": false, "code": "UNSUPPORTED_API_VERSION", "message": "Unsupported API version. Use /api/v1.", "supportedVersions": ["v1"] }
```

- `/api/v2/...` and `/api/v99/...` (any `v` + digits, in any case) return 404 `UNSUPPORTED_API_VERSION`.
- `/api/v1/unknown` and `/api/version2` return 404 `NOT_FOUND`.
- Validation, 401/403, 429 and 500 errors are unchanged.
- No error contains a stack trace or file path, in production or elsewhere.

## Frontend

All requests go through `API_BASE_URL`:

- `api/client.ts`: `fetch`;
- `api/upload.ts`: XHR with progress;
- `api/session.ts`: token refresh.

No component writes an API address. The API modules (`api/*Api.ts`) pass paths such as `/products`, so the
prefix is added only once.

- **Development:** leave `VITE_API_URL` empty. Requests go to `/api/v1/...`, and Vite forwards `/api` to the backend.
- **Production:** set `VITE_API_URL` to the API's origin (`https://shopsphere-api.onrender.com`). An address that
  already ends in `/api` or `/api/v1` also works, because `apiOrigin()` removes it. So `/api/v1/api/v1` can't happen.
- **Saved pictures:** paths such as `/api/uploads/...` and `/api/users/:id/photo` get the origin added in front
  (`utils/assetUrl.ts`). They have no version.
- **Socket.IO:** connects to `API_ORIGIN` at `/socket.io`. It is not versioned, because it is not part of the
  REST API.

To move the app to a new version, change `API_VERSION` in `frontend/api-version.mjs`, once the backend serves it.

## Backward compatibility

The API's consumers were checked:

- the website (this repository);
- links to saved pictures in the database;
- the browsers' sign-in cookies;
- the Vercel link-preview function;
- an optional outside cron (`POST /api/v1/campaigns/schedule/run`).

There is no mobile app, payment gateway or webhook yet. Cash on delivery is the only payment method.

The migration works like this:

1. **Old paths still work, with the same code.** `legacyRoutes` hands `/api/...` to the v1 router itself, so
   middleware, validation, rate limits, authentication and controllers are shared. Methods, bodies, headers and
   responses are kept, and nothing is redirected, so POST/PUT/PATCH/DELETE work as before. Deprecation headers point
   at the v1 path.
2. **Rate limits are shared.** Each limiter is one middleware instance, so `/api/auth/login` and
   `/api/v1/auth/login` count against the same limit. The old path is no way around a limit.
3. **Saved URLs never change.** Product photos (`/api/uploads/products/<file>`) and profile photos
   (`/api/users/<id>/photo?v=`) are stored in the database. They have no version, and `assetRoutes.ts` always serves
   them, even with `API_LEGACY_ROUTES=off`. A future version won't break them.
4. **Sign-in cookies move once.** The refresh cookie (`ss_refresh`) and the device cookie (`ss_device`) now live
   under `/api/v1/auth`. A browser signed in before the update still holds them under `/api/auth`, where
   `/api/v1/auth` never receives them. The move works like this:
   - When `/api/v1/auth/refresh` finds no cookie in a browser that was signed in (`REFRESH_TOKEN_MISSING` while the
     session hint is set), the app tries `POST /api/auth/refresh` **once**.
   - The old path renews the session, sets both cookies under `/api/v1/auth` and clears them under `/api/auth`
     (`middleware/apiVersionMiddleware.ts`).
   - Nobody is signed out by the update.
   - The guest cookie (`ss_guest`) keeps path `/api`, which covers every version.
5. **Old app bundles still work.** Tabs opened before the update, and browsers caching the old JavaScript, call
   `/api/...` and keep working until they reload.

### Deprecation policy

- The old unversioned paths have been **deprecated since 2026-12-22** (the v1 release). They will be removed only
  after every client has moved.
- **Watch** for the `Deprecation` header in responses, or for old paths still being called in the host's logs.
  Then announce a date with `API_LEGACY_SUNSET=YYYY-MM-DD`. Every legacy response then carries a `Sunset` header.
- **Remove** them with `API_LEGACY_ROUTES=off` once nothing calls them. They then return `404 NOT_FOUND`, and
  v1, saved pictures and the health check keep working. Leave at least a few weeks after deploying the new
  frontend, so the cookies move as users come back.
- A version (for example v1, after v2 exists) is retired the same way: set its `status: 'deprecated'` and
  `sunsetAt` in `VERSION_INFO`. Its responses then carry `Deprecation` and `Sunset`. Remove it after the date.

## Security

All existing security middleware runs on every path, because it is mounted in `app.js` before `/api`:

- security headers (Helmet, CSP, HSTS);
- CORS;
- the general rate limit;
- the JSON size limit;
- the input sanitiser.

Inside the routes, nothing changed:

- authentication (`authMiddleware`) and roles (`authorize`, `requireApprovedSeller`);
- the CSRF header on cookie endpoints;
- Zod validation and endpoint limits.

Specific points:

- **General rate limit:** it skips only pictures and the health check, with or without a version segment
  (`/^\/(v\d+\/)?(health$|uploads\/|users\/[^/]+\/photo$)/`).
- **CORS:** only the trusted origins (`CLIENT_URL`) get credentials. The version headers are exposed to the
  frontend.
- **Version endpoint:** shows no secrets, tokens or configuration. Error messages never echo internals.
- **`authorize()`:** now carries its `roles` as a property, so `scripts/apiRoutes.ts` can show who may call each
  route. Its behaviour is unchanged.

## Adding version 2

Add v2 only when a change can't be made compatibly in v1, for example a different response shape or a removed
field. Adding optional fields or new endpoints happens in v1.

1. `config/apiVersion.ts`: add `'v2'` to `API_VERSIONS` and give it an entry in `VERSION_INFO`. Keep
   `CURRENT_API_VERSION` at `v1` until the website has moved.
2. `routes/v2/index.ts`: copy the shape of `routes/v1/index.ts`. Reuse every router that didn't change, and mount
   new routers only for the modules that did, for example `routes/v2/productRoutes.ts` with its own validator or
   serializer.
3. Keep business logic in `services/`. Version-specific code only reads a request (validator) and shapes a
   response (controller or serializer), so a v2 change can't affect v1.
4. `routes/index.ts`: add `v2: v2Routes` to `VERSION_ROUTERS`. `tagVersion` sets `API-Version: v2`, and
   `/api/v2/...` stops returning `UNSUPPORTED_API_VERSION`.
5. Add types for changed replies in `shared/src`, list v2 in the validation test, and generate its endpoint list.
6. Move the website by changing `API_VERSION` in `frontend/api-version.mjs`. When v1 should go, mark it
   deprecated (see Deprecation policy).

Don't create empty v2 folders ahead of time: there is no v2 yet.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `API_LEGACY_ROUTES` (backend) | on | `off`: the old unversioned paths return 404 |
| `API_LEGACY_SUNSET` (backend) | none | A date (e.g. `2027-06-30`), sent as the legacy paths' `Sunset` header and in `/api/v1/version` |
| `VITE_API_URL` (frontend) | empty | The API's origin. The app adds `/api/v1` itself |

Nothing else changed. If an outside cron calls the campaign schedule, point it at
`POST /api/v1/campaigns/schedule/run`. The old path keeps working until the legacy paths are turned off.

## Testing

- `backend/test/apiVersioning.test.ts` checks:
  - every v1 route is mounted, and the version endpoint works;
  - unsupported versions are refused, and unknown resources get 404;
  - sign-in, refresh and sign-out work on v1, protected routes stay protected and roles are enforced;
  - uploads work, and saved URLs still load with the legacy paths off;
  - the legacy paths: same answers, deprecation headers, no redirects, cookie move, sunset, turning them off;
  - security headers, CORS, shared rate limits and operator rejection.
- Every other backend test file calls `/api/v1`.
- `npm run api:routes -- --check` (backend) says whether [API_ENDPOINTS.md](API_ENDPOINTS.md) still matches the
  routers.
