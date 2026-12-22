import { API_ORIGIN } from '../config/api.ts';

// Files served by our backend (e.g. uploaded profile photos) are stored as paths like
// "/api/users/…/photo" or "/api/uploads/products/…". These saved paths have no API version and never change
// (docs/API_VERSIONING.md). In production the API runs on another domain (VITE_API_URL),
// so those paths need its address in front. Full URLs (e.g. Google photos) are left alone.

export const assetUrl = (url: string) => (url.startsWith('/api/') ? `${API_ORIGIN}${url}` : url);
