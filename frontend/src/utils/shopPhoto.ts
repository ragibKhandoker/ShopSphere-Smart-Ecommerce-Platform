// Prepares a shop's logo or banner for upload, so a phone photo of several MB uploads quickly. The logo
// is cropped to a centred square; the banner keeps its shape (the page crops it to fit the screen).
import type { ShopPhoto } from '../types/seller.ts';
import { openPicture, toBlob } from './profilePhoto.ts';

const LOGO_SIZE = 512;
const BANNER_WIDTH = 1920;
const MIN_WIDTH: Record<ShopPhoto, number> = { logo: 100, banner: 600 };

export async function prepareShopPhoto(photo: ShopPhoto, file: File): Promise<Blob> {
  const bitmap = await openPicture(file);
  try {
    const { width, height } = bitmap;
    const side = Math.min(width, height);
    if (photo === 'logo' ? side < MIN_WIDTH.logo : width < MIN_WIDTH.banner) {
      throw new Error(
        photo === 'logo' ? 'That image is too small. Please use one at least 100×100 pixels.' : 'That image is too small. Please use one at least 600 pixels wide.',
      );
    }
    const [from, to] =
      photo === 'logo'
        ? [{ x: (width - side) / 2, y: (height - side) / 2, w: side, h: side }, { w: Math.min(side, LOGO_SIZE), h: Math.min(side, LOGO_SIZE) }]
        : [{ x: 0, y: 0, w: width, h: height }, { w: Math.min(width, BANNER_WIDTH), h: Math.round(height * Math.min(1, BANNER_WIDTH / width)) }];

    const canvas = document.createElement('canvas');
    canvas.width = to.w;
    canvas.height = to.h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Your browser could not process this image.');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, from.x, from.y, from.w, from.h, 0, 0, to.w, to.h);
    // A browser that can't write WebP gives a PNG: transparency is kept either way.
    const blob = await toBlob(canvas, 'image/webp', 0.86);
    if (!blob) throw new Error('This image could not be used. Please try another one.');
    return blob;
  } finally {
    bitmap.close();
  }
}
