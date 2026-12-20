// The picture social networks show with a shared link: 1200 × 630, the size they all recommend. The whole product
// stays visible (white at the sides), and it is a JPG, because not every network reads WEBP or AVIF.

const WIDTH = 1200;
const HEIGHT = 630;
const CLOUDINARY_UPLOAD = '/image/upload/';

export interface ShareImage {
  url: string;
  width?: number;
  height?: number;
}

/** `image` as stored on the product. null: there is none, or no full address can be made of it. */
export const shareImage = (image: string | undefined, apiOrigin: string): ShareImage | null => {
  if (!image || !URL.canParse(image, apiOrigin)) return null;
  const url = new URL(image, apiOrigin);
  if (!/^https?:$/.test(url.protocol)) return null;

  if (url.hostname === 'res.cloudinary.com' && url.pathname.includes(CLOUDINARY_UPLOAD)) {
    url.pathname = url.pathname.replace(CLOUDINARY_UPLOAD, `${CLOUDINARY_UPLOAD}c_pad,b_white,w_${WIDTH},h_${HEIGHT},f_jpg,q_auto/`);
    return { url: url.href, width: WIDTH, height: HEIGHT };
  }
  if (url.hostname === 'images.unsplash.com') {
    const size = { w: String(WIDTH), h: String(HEIGHT), fit: 'fill', fill: 'solid', 'fill-color': 'ffffff', fm: 'jpg', q: '75' };
    for (const [key, value] of Object.entries(size)) url.searchParams.set(key, value);
    url.searchParams.delete('auto');
    return { url: url.href, width: WIDTH, height: HEIGHT };
  }
  // Any other photo is used as it is.
  return { url: url.href };
};
