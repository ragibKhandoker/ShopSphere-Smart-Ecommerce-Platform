// Where the API is (docs/API_VERSIONING.md). Every request goes through API_BASE_URL (api/client.ts, api/upload.ts,
// api/session.ts): no component writes an API address of its own.
//
//   VITE_API_URL empty   the API is on this site: "/api/v1/..." (the dev server and the live site forward /api)
//   VITE_API_URL set     the API's origin, e.g. https://shopsphere-api.onrender.com -> ".../api/v1/..."
import { API_PREFIX, API_VERSION, apiOrigin } from '../../api-version.mjs';

export { API_PREFIX, API_VERSION };

/** The API's origin, or '' when it is this site. Also the address of the live connection (Socket.IO). */
export const API_ORIGIN: string = apiOrigin(import.meta.env.VITE_API_URL);

/** "https://api.example.com/api/v1", or "/api/v1". */
export const API_BASE_URL = `${API_ORIGIN}${API_PREFIX}`;

/**
 * The API's old unversioned paths. Used once and for nothing else: a browser signed in before the API had versions
 * keeps its sign-in cookie under /api/auth, which only the old refresh path receives (api/session.ts).
 */
export const LEGACY_API_BASE_URL = `${API_ORIGIN}/api`;
