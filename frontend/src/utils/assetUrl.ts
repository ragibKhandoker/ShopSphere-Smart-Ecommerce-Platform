// Files served by our backend (e.g. uploaded profile photos) are stored as paths like
// "/api/users/…/photo". In production the API runs on another domain (VITE_API_URL),
// so those paths need its address in front. Full URLs (e.g. Google photos) are left alone.
const API_ORIGIN: string = import.meta.env.VITE_API_URL || '';

export const assetUrl = (url: string) => (url.startsWith('/api/') ? `${API_ORIGIN}${url}` : url);
