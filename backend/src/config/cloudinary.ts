import { v2 as cloudinary } from 'cloudinary';

// Cloudinary client for product photos. The API secret stays on the server: it is read from
// the environment here and never sent to the browser or written to a log.
//
// Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET (or the single
// CLOUDINARY_URL from the Cloudinary dashboard).

/** The part of the SDK the app uses (kept small so tests can stand in for it). */
export interface CloudinaryClient {
  uploader: {
    upload_stream(
      options: Record<string, unknown>,
      callback: (error: { message?: string; http_code?: number } | undefined, result?: CloudinaryUploadResult) => void,
    ): { end(chunk: Buffer): unknown };
    destroy(publicId: string, options?: Record<string, unknown>): Promise<{ result?: string }>;
  };
}

export interface CloudinaryUploadResult {
  public_id: string;
  secure_url: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
}

export const isCloudinaryConfigured = () => {
  const env = process.env;
  return Boolean(env.CLOUDINARY_URL || (env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET));
};

let configuredFor = '';

/** The configured client, or null when Cloudinary isn't set up. */
export const cloudinaryClient = (): CloudinaryClient | null => {
  if (!isCloudinaryConfigured()) return null;
  const env = process.env;
  const key = `${env.CLOUDINARY_URL}|${env.CLOUDINARY_CLOUD_NAME}|${env.CLOUDINARY_API_KEY}`;
  if (configuredFor !== key) {
    // With only CLOUDINARY_URL set, the SDK reads it from the environment by itself.
    if (env.CLOUDINARY_CLOUD_NAME) {
      cloudinary.config({
        cloud_name: env.CLOUDINARY_CLOUD_NAME,
        api_key: env.CLOUDINARY_API_KEY,
        api_secret: env.CLOUDINARY_API_SECRET,
        secure: true,
      });
    } else {
      cloudinary.config({ secure: true });
    }
    configuredFor = key;
  }
  return cloudinary as unknown as CloudinaryClient;
};
