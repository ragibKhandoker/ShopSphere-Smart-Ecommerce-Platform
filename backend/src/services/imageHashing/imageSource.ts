// Where a product photo's bytes come from, for hashing (docs/COPIED_PHOTOS.md).
//
//   local       read from LOCAL_UPLOAD_DIR (only names this app generated: no path tricks).
//   cloudinary  downloaded from its secure_url (Cloudinary's copy is resized WEBP; uploads are hashed from the
//               original bytes when they arrive, see copied-photo-detection.service.ts).
//   external    a seller's photo link, downloaded by the server.
//
// Downloads are the risky part: a seller chooses the URL. So only http(s), only public addresses (the address is
// checked when the connection is made, after DNS, so a name can't be pointed at an internal service), at most 3
// redirects (each checked again), a size limit enforced while reading, and a timeout.

import dns from 'node:dns';
import fs from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { imageHashingConfig } from '../../config/imageHashing.ts';
import { localImagePath } from '../imageStorage.ts';

export class ImageSourceError extends Error {
  /** Worth trying again later (network trouble, the site is down). */
  transient: boolean;
  constructor(message: string, transient: boolean) {
    super(message);
    this.name = 'ImageSourceError';
    this.transient = transient;
  }
}

export interface PhotoRef {
  url: string;
  provider: string;
  publicId: string;
}

// ---------- Address checks ----------

const v4ToInt = (ip: string) => ip.split('.').reduce((n, part) => (n << 8) + Number(part), 0) >>> 0;
const inV4 = (ip: string, cidr: string) => {
  const [base, bits] = cidr.split('/');
  const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return (v4ToInt(ip) & mask) === (v4ToInt(base) & mask);
};
const BLOCKED_V4 = ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4'];

/** Is this an address on the public internet (not loopback, private, link-local, reserved or multicast)? */
export const isPublicAddress = (ip: string): boolean => {
  if (net.isIPv4(ip)) return !BLOCKED_V4.some((c) => inV4(ip, c));
  if (!net.isIPv6(ip)) return false;
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPublicAddress(mapped[1]);
  if (v6 === '::' || v6 === '::1') return false;
  // fc00::/7 unique local, fe80::/10 link-local, ff00::/8 multicast, 2001:db8::/32 documentation, 64:ff9b:: NAT64.
  return !/^(f[cd]|fe[89ab]|ff|2001:db8|64:ff9b)/.test(v6);
};

/** dns.lookup that refuses non-public answers: used by the connection itself, so what is checked is what is used. */
const publicLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 0);
    const list = (addresses as dns.LookupAddress[]).filter((a) => isPublicAddress(a.address));
    if (!list.length) return callback(Object.assign(new Error('The photo’s address isn’t on the public internet'), { code: 'EBLOCKED' }), '', 0);
    if ((options as dns.LookupOptions).all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    callback(null, list[0].address, list[0].family);
  });
};

// ---------- Download ----------

const MAX_REDIRECTS = 3;

const download = (url: URL, maxBytes: number, timeoutMs: number, redirects = 0): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return reject(new ImageSourceError('Only http(s) photo links can be checked', false));
    if (url.username || url.password) return reject(new ImageSourceError('Photo links with a user name or password aren’t allowed', false));
    if (net.isIP(url.hostname.replace(/^\[|\]$/g, '')) && !isPublicAddress(url.hostname.replace(/^\[|\]$/g, ''))) {
      return reject(new ImageSourceError('The photo’s address isn’t on the public internet', false));
    }
    const client = url.protocol === 'https:' ? https : http;
    const req = client.get(
      url,
      { lookup: publicLookup, timeout: timeoutMs, headers: { 'user-agent': 'ShopSphere-ImageCheck/1.0', accept: 'image/jpeg,image/png,image/webp' } },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirects >= MAX_REDIRECTS) return reject(new ImageSourceError('The photo link redirects too many times', false));
          let next: URL;
          try {
            next = new URL(res.headers.location, url);
          } catch {
            return reject(new ImageSourceError('The photo link redirects to an invalid address', false));
          }
          return download(next, maxBytes, timeoutMs, redirects + 1).then(resolve, reject);
        }
        if (status !== 200) {
          res.resume();
          return reject(new ImageSourceError(`The photo link answered ${status}`, status === 429 || status >= 500));
        }
        const declared = Number(res.headers['content-length']);
        if (declared > maxBytes) {
          res.destroy();
          return reject(new ImageSourceError('The photo is too large', false));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            res.destroy();
            reject(new ImageSourceError('The photo is too large', false));
          } else chunks.push(chunk);
        });
        res.on('end', () => resolve(Buffer.concat(chunks)));
        res.on('error', () => reject(new ImageSourceError('The photo download was interrupted', true)));
      },
    );
    req.on('timeout', () => req.destroy(new ImageSourceError('The photo took too long to download', true)));
    req.on('error', (err: Error & { code?: string }) => {
      if (err instanceof ImageSourceError) return reject(err);
      if (err.code === 'EBLOCKED') return reject(new ImageSourceError('The photo’s address isn’t on the public internet', false));
      if (err.code === 'ENOTFOUND') return reject(new ImageSourceError('The photo link’s site doesn’t exist', false));
      reject(new ImageSourceError('The photo couldn’t be downloaded', true));
    });
  });

/** Downloads a photo link safely (see the file's header). */
export const fetchPhotoLink = (link: string) => {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return Promise.reject(new ImageSourceError('The photo link isn’t a valid address', false));
  }
  const cfg = imageHashingConfig();
  return download(url, cfg.maxFileSize, cfg.fetchTimeoutMs);
};

// ---------- Any product photo ----------

type Loader = (photo: PhotoRef) => Promise<Buffer>;

const defaultLoader: Loader = async (photo) => {
  if (photo.provider === 'local') {
    const file = localImagePath(photo.publicId);
    if (!file) throw new ImageSourceError('Not a photo stored by this app', false);
    const stat = await fs.stat(file).catch(() => null);
    if (!stat) throw new ImageSourceError('The photo file is missing on the server', false);
    if (stat.size > imageHashingConfig().maxFileSize) throw new ImageSourceError('The photo is too large', false);
    return fs.readFile(file);
  }
  return fetchPhotoLink(photo.url);
};

let override: Loader | null = null;

/** Tests: serve photos from memory instead of the disk and the network (null: back to normal). */
export const setPhotoLoader = (loader: Loader | null) => {
  override = loader;
};

/** The photo's bytes, wherever it is stored. Throws ImageSourceError. */
export const loadPhoto = (photo: PhotoRef) => (override ?? defaultLoader)(photo);
