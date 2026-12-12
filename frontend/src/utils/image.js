// Unsplash and Cloudinary serve any size on request, so ask for roughly the size each image
// is actually shown at instead of the large originals stored in the database.
import { assetUrl } from './assetUrl.ts';

const QUALITY = 70;
const CLOUDINARY_UPLOAD = '/image/upload/';

// Same photo at `width` px wide (height scaled to keep the stored aspect ratio).
export function sized(url, width) {
  if (!url) return url;
  // Photos saved on our own server: served by the API (on another domain in production).
  if (url.startsWith('/api/')) return assetUrl(url);
  // Cloudinary: resized, best format for the browser (WEBP / AVIF) and automatic quality.
  if (url.includes('res.cloudinary.com') && url.includes(CLOUDINARY_UPLOAD)) {
    return url.replace(CLOUDINARY_UPLOAD, `${CLOUDINARY_UPLOAD}c_limit,w_${width},f_auto,q_auto/`);
  }
  if (!url.includes('images.unsplash.com')) return url;
  const u = new URL(url);
  const w = Number(u.searchParams.get('w'));
  const h = Number(u.searchParams.get('h'));
  u.searchParams.set('w', String(width));
  if (w && h) u.searchParams.set('h', String(Math.round((width * h) / w)));
  u.searchParams.set('q', String(QUALITY));
  return u.toString();
}

// Fixed-size image (thumbnails, cards): normal + sharp version for high-density screens.
export function fixedImg(url, width) {
  return { src: sized(url, width), srcSet: `${sized(url, width)} 1x, ${sized(url, width * 2)} 2x` };
}

// Fluid image (banners): the browser picks the smallest file that fills `sizes`.
export function fluidImg(url, widths, sizes) {
  return {
    src: sized(url, widths[Math.floor(widths.length / 2)]),
    srcSet: widths.map((w) => `${sized(url, w)} ${w}w`).join(', '),
    sizes,
  };
}
