// Field-level encryption of personal data at rest (docs/DATA_ENCRYPTION_MIGRATION.md).
//
//   DATA_ENCRYPTION_KEY              32 random bytes, as 64 hex characters or base64 (44 characters). Required:
//                                    the server refuses to start without it. Generate one with
//                                    `npm run migration:encrypt -- --generate-key`.
//   DATA_ENCRYPTION_PREVIOUS_KEYS    Optional, comma-separated: older keys, only to read values encrypted before a
//                                    key rotation (docs/DATA_ENCRYPTION_MIGRATION.md, "Key rotation").
//
// The keys are only ever read here. They are never logged, sent or stored: what appears in logs and reports is
// a short key id derived from the key (8 hex characters), which can't be turned back into the key.

/** A key that is missing or not usable. The message names the variable, never its value. */
export class DataEncryptionConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DataEncryptionConfigError';
  }
}

const HEX_KEY = /^[0-9a-f]{64}$/i;
const BASE64_KEY = /^[A-Za-z0-9+/]{43}=?$|^[A-Za-z0-9_-]{43}$/;

/** Reads one key: exactly 32 bytes, and not an obvious placeholder (all bytes the same). */
export const parseDataKey = (raw: string, name: string): Buffer => {
  const value = raw.trim();
  let key: Buffer | null = null;
  if (HEX_KEY.test(value)) key = Buffer.from(value, 'hex');
  else if (BASE64_KEY.test(value)) key = Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (!key || key.length !== 32) {
    throw new DataEncryptionConfigError(`${name} must be 32 random bytes: 64 hex characters or 44 base64 characters (npm run migration:encrypt -- --generate-key)`);
  }
  if (key.every((b) => b === key[0])) {
    throw new DataEncryptionConfigError(`${name} is a placeholder (every byte the same): generate a random key (npm run migration:encrypt -- --generate-key)`);
  }
  return key;
};

export interface DataEncryptionKeys {
  /** Encrypts everything new; also the key for the search lookups. */
  current: Buffer;
  /** Only decrypt values written before a rotation. */
  previous: Buffer[];
}

/** The configured keys. Throws DataEncryptionConfigError when the key is missing or invalid. */
export const dataEncryptionKeys = (env: NodeJS.ProcessEnv = process.env): DataEncryptionKeys => {
  const raw = env.DATA_ENCRYPTION_KEY ?? '';
  if (!raw.trim()) {
    throw new DataEncryptionConfigError('DATA_ENCRYPTION_KEY is not set. Add it to backend/.env (see .env.example and docs/DATA_ENCRYPTION_MIGRATION.md).');
  }
  const current = parseDataKey(raw, 'DATA_ENCRYPTION_KEY');
  const previous = (env.DATA_ENCRYPTION_PREVIOUS_KEYS ?? '')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean)
    .map((k, i) => parseDataKey(k, `DATA_ENCRYPTION_PREVIOUS_KEYS (key ${i + 1})`))
    .filter((k) => !k.equals(current));
  return { current, previous };
};

// ---------- Which fields are encrypted ----------

/**
 * A keyed hash kept next to an encrypted field so it can still be found by an exact value (the admin's user
 * search by phone number). Never decryptable; the same input always gives the same hash.
 */
export interface LookupField {
  /** The encrypted field it is made from (a top-level path). */
  source: string;
  /** Where the hash is stored. */
  field: string;
  /** The form that is hashed, or null when the value can't be looked up (too short, empty). */
  normalize: (value: string) => string | null;
}

export interface EncryptedCollection {
  /** The Mongoose model name. */
  model: string;
  /** Dotted paths; a segment may be an array of subdocuments (addresses.phone is every address's phone). */
  paths: readonly string[];
  /** Values that are no personal data and must stay searchable as they are (a redaction marker). */
  plainValues?: readonly string[];
  lookups?: readonly LookupField[];
}

/**
 * Phone numbers are matched on their last 10 digits, so 01712-345678, +8801712345678 and 01712345678 are the
 * same number (as in services/referralRewards.ts). Fewer than 6 digits: not a number anybody searches for.
 */
export const phoneLookupKey = (value: string): string | null => {
  const digits = value.replace(/\D/g, '');
  return digits.length >= 6 ? digits.slice(-10) : null;
};

/**
 * The one list of encrypted fields: the models (models/plugins/encryptedFields.ts) and the migration
 * (services/encryptionMigration.ts) both read it. Keyed by MongoDB collection name.
 *
 * Deliberately NOT encrypted (docs/DATA_ENCRYPTION_MIGRATION.md, "Fields that stay readable"):
 *   - email: sign-in looks it up, it has a unique index, and admins search it by any part;
 *   - name / fullName: admin and seller searches match any part of it, and shops and reviews show names;
 *   - city, state, country: seller analytics group orders by them;
 *   - password: already a one-way bcrypt hash, which is stronger than any reversible encryption;
 *   - seller.contactPhone / contactEmail / location: published on the shop's page on purpose.
 * No card numbers, CVVs or PINs are stored anywhere (payment is cash on delivery or manual).
 */
export const ENCRYPTED_FIELDS = {
  users: {
    model: 'User',
    paths: ['phone', 'dateOfBirth', 'addresses.phone', 'addresses.street'],
    lookups: [{ source: 'phone', field: 'phoneLookup', normalize: phoneLookupKey }],
  },
  orders: {
    model: 'Order',
    paths: ['shippingAddress.phone', 'shippingAddress.street'],
    // Closing an account replaces the phone on its orders with this marker (services/accountClosure.ts).
    plainValues: ['Removed'],
  },
  pendingregistrations: {
    model: 'PendingRegistration',
    paths: ['phone'],
  },
  // Messages copied from flagged conversations, and admins' notes on them (docs/FLAGGED_CHATS.md).
  flaggedchats: {
    model: 'FlaggedChat',
    paths: ['evidence.text'],
  },
  flaggedchatnotes: {
    model: 'FlaggedChatNote',
    paths: ['text'],
  },
} as const satisfies Record<string, EncryptedCollection>;

export type EncryptedCollectionName = keyof typeof ENCRYPTED_FIELDS;
export const ENCRYPTED_COLLECTIONS = Object.keys(ENCRYPTED_FIELDS) as EncryptedCollectionName[];
