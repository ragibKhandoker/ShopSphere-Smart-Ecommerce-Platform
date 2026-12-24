// Encrypts and decrypts single field values (docs/DATA_ENCRYPTION_MIGRATION.md, "How a value is encrypted").
//
// An encrypted value is one string, so it fits the String fields it replaces:
//
//   enc:v1:<key id>:<iv>:<tag>:<ciphertext>
//
//   enc:v1     the format: anything else is plain text (a value is never guessed to be encrypted)
//   key id     8 hex characters derived from the key that encrypted it, so rotated keys can still be found
//   iv         12 random bytes, new for every value (base64url, 16 characters)
//   tag        the 16-byte AES-GCM authentication tag (base64url, 22 characters): any change is detected
//   ciphertext AES-256-GCM of the UTF-8 text (base64url)
//
// The AES key and the lookup (HMAC) key are both derived from DATA_ENCRYPTION_KEY with HKDF, so the same secret is
// never used by two algorithms. Nothing here logs; error messages never contain values, keys or tags.
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { dataEncryptionKeys, type DataEncryptionKeys } from '../config/dataEncryption.ts';

export const ENCRYPTED_PREFIX = 'enc:v1:';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const AAD = Buffer.from('shopsphere:field:v1');
const SALT = Buffer.from('shopsphere-data-encryption');

/** The exact shape of an encrypted value. Strict, so plain text is never mistaken for one. */
const TOKEN = /^enc:v1:([0-9a-f]{8}):([A-Za-z0-9_-]{16}):([A-Za-z0-9_-]{22}):([A-Za-z0-9_-]*)$/;

export type DataEncryptionErrorCode = 'NOT_CONFIGURED' | 'MALFORMED' | 'UNKNOWN_KEY' | 'TAMPERED' | 'ENCRYPT_FAILED';

/** A value that can't be encrypted or decrypted. The message is safe to log: it never holds the value. */
export class DataEncryptionError extends Error {
  code: DataEncryptionErrorCode;
  constructor(code: DataEncryptionErrorCode, message: string) {
    super(message);
    this.name = 'DataEncryptionError';
    this.code = code;
  }
}

interface DerivedKey {
  id: string;
  aes: Buffer;
  mac: Buffer;
}

const derive = (master: Buffer): DerivedKey => {
  const sub = (info: string, length: number) => Buffer.from(hkdfSync('sha256', master, SALT, info, length));
  return { id: sub('key-id:v1', 4).toString('hex'), aes: sub('aes-256-gcm:v1', 32), mac: sub('hmac-lookup:v1', 32) };
};

interface KeyRing {
  current: DerivedKey;
  byId: Map<string, DerivedKey>;
}

let cached: { source: string; ring: KeyRing } | null = null;

/** The keys from the environment, derived once (again only when the variables change, e.g. in tests). */
const keyRing = (): KeyRing => {
  const source = `${process.env.DATA_ENCRYPTION_KEY ?? ''}|${process.env.DATA_ENCRYPTION_PREVIOUS_KEYS ?? ''}`;
  if (cached?.source === source) return cached.ring;
  let keys: DataEncryptionKeys;
  try {
    keys = dataEncryptionKeys();
  } catch (err) {
    throw new DataEncryptionError('NOT_CONFIGURED', (err as Error).message);
  }
  const current = derive(keys.current);
  const byId = new Map([[current.id, current]]);
  for (const old of keys.previous) {
    const d = derive(old);
    if (!byId.has(d.id)) byId.set(d.id, d);
  }
  cached = { source, ring: { current, byId } };
  return cached.ring;
};

/** True for a string in the encrypted format (checked strictly; nothing is decrypted). */
export const isEncryptedValue = (value: unknown): value is string => typeof value === 'string' && TOKEN.test(value);

/** Starts like an encrypted value. One that isn't also isEncryptedValue is damaged and must not be touched. */
export const looksEncrypted = (value: unknown): value is string => typeof value === 'string' && value.startsWith('enc:');

/** The id of the key that encrypted the value, or null for anything else. */
export const keyIdOf = (value: unknown): string | null => (isEncryptedValue(value) ? value.slice(ENCRYPTED_PREFIX.length, ENCRYPTED_PREFIX.length + 8) : null);

/** The id of DATA_ENCRYPTION_KEY: safe to print, it can't be turned back into the key. */
export const currentKeyId = () => keyRing().current.id;

/** Encrypted with an older key (DATA_ENCRYPTION_PREVIOUS_KEYS): re-encrypt it to finish a rotation. */
export const needsRotation = (value: unknown) => {
  const id = keyIdOf(value);
  return id !== null && id !== currentKeyId();
};

/** Encrypts a string with the current key and a new random IV. */
export const encryptValue = (plain: string): string => {
  if (typeof plain !== 'string') throw new DataEncryptionError('ENCRYPT_FAILED', 'Only text can be encrypted');
  const { current } = keyRing();
  try {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', current.aes, iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(AAD);
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${ENCRYPTED_PREFIX}${current.id}:${iv.toString('base64url')}:${tag.toString('base64url')}:${body.toString('base64url')}`;
  } catch {
    throw new DataEncryptionError('ENCRYPT_FAILED', 'A value could not be encrypted');
  }
};

/** Decrypts a value made by encryptValue. Throws DataEncryptionError when it is damaged, changed or from an unknown key. */
export const decryptValue = (token: string): string => {
  const match = typeof token === 'string' ? TOKEN.exec(token) : null;
  if (!match) throw new DataEncryptionError('MALFORMED', 'A stored value is not in the encrypted format');
  const [, id, iv, tag, body] = match;
  const key = keyRing().byId.get(id);
  if (!key) {
    throw new DataEncryptionError('UNKNOWN_KEY', `A stored value was encrypted with a key that isn't configured (key id ${id}). Check DATA_ENCRYPTION_KEY and DATA_ENCRYPTION_PREVIOUS_KEYS.`);
  }
  try {
    const decipher = createDecipheriv('aes-256-gcm', key.aes, Buffer.from(iv, 'base64url'), { authTagLength: TAG_BYTES });
    decipher.setAAD(AAD);
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    throw new DataEncryptionError('TAMPERED', 'A stored value failed its integrity check: it was changed or damaged');
  }
};

/** Plain text stays as it is (data from before the migration); encrypted values are decrypted. */
export const revealValue = <T>(value: T): T | string => (isEncryptedValue(value) ? decryptValue(value) : value);

/** The keyed hash of an already normalised value, for exact-match lookups (base64url, 43 characters). */
export const lookupHash = (normalized: string): string => createHmac('sha256', keyRing().current.mac).update(normalized, 'utf8').digest('base64url');

/** Signs a text with the current key, for records that must show when they were changed (services/chatFlags/accessLog.ts). */
export const signText = (text: string) => {
  const { current } = keyRing();
  return { keyId: current.id, signature: createHmac('sha256', current.mac).update(`signed:${text}`, 'utf8').digest('base64url') };
};

/** null: signed with a key that isn't configured any more. */
export const isSignedText = (text: string, keyId: string, signature: string): boolean | null => {
  const key = keyRing().byId.get(keyId);
  return key ? sameLookup(createHmac('sha256', key.mac).update(`signed:${text}`, 'utf8').digest('base64url'), signature) : null;
};

/** Compares two lookup hashes in constant time. */
export const sameLookup = (a: unknown, b: unknown) =>
  typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * For startup: the key is set and valid, and a value survives a round trip. Throws DataEncryptionError
 * (code NOT_CONFIGURED) with a message that names the variable but never shows it.
 */
export const assertDataEncryptionReady = () => {
  const ring = keyRing();
  const probe = randomBytes(16).toString('hex');
  if (decryptValue(encryptValue(probe)) !== probe) throw new DataEncryptionError('NOT_CONFIGURED', 'Data encryption self-test failed');
  return { keyId: ring.current.id, previousKeys: ring.byId.size - 1 };
};
