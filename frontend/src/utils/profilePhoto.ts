// Prepares a chosen picture for upload as a profile photo: checks it, crops it to a centred
// square and shrinks it to 400×400, so even a 10 MB phone photo uploads as ~30–60 KB.

const ACCEPTED = ['image/jpeg', 'image/png', 'image/webp'];
export const PHOTO_ACCEPT = ACCEPTED.join(',');
const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const SIZE = 400;
/** Must stay under the server's limit (MAX_PHOTO_BYTES in backend models/ProfilePhoto.ts). */
const MAX_UPLOAD_BYTES = 290 * 1024;

export const toBlob = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/** Checks a chosen file and opens it. Close the bitmap afterwards. */
export async function openPicture(file: File): Promise<ImageBitmap> {
  if (!ACCEPTED.includes(file.type)) throw new Error('Please choose a JPG, PNG or WebP image.');
  if (file.size > MAX_SOURCE_BYTES) throw new Error('That image is over 10 MB. Please choose a smaller one.');

  try {
    // Respects the photo's rotation from the camera (EXIF orientation).
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('This image could not be opened. Please try another one.');
  }
}

export async function prepareProfilePhoto(file: File): Promise<Blob> {
  const bitmap = await openPicture(file);
  const side = Math.min(bitmap.width, bitmap.height);
  if (side < 64) {
    bitmap.close();
    throw new Error('That image is too small. Please use one at least 64×64 pixels.');
  }

  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Your browser could not process this image.');
  ctx.imageSmoothingQuality = 'high';
  // Centre crop to a square, then scale.
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, SIZE, SIZE);
  bitmap.close();

  // WebP where the browser can make it, otherwise JPEG; lower the quality until it fits.
  for (const quality of [0.86, 0.75, 0.6]) {
    let blob = await toBlob(canvas, 'image/webp', quality);
    if (!blob || blob.type !== 'image/webp') blob = await toBlob(canvas, 'image/jpeg', quality);
    if (blob && blob.size <= MAX_UPLOAD_BYTES) return blob;
  }
  throw new Error('This image could not be made small enough. Please try another one.');
}
