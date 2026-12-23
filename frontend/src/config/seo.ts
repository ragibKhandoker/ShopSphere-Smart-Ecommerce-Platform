import { seoSite } from '../../seo/config.mjs';
import { API_ORIGIN } from './api.ts';

/** The shop as search engines and shared links name it (docs/SEO.md): VITE_SITE_URL, VITE_SITE_NAME… */
export const site = seoSite(import.meta.env, window.location.origin, API_ORIGIN);
