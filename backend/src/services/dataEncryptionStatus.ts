// Startup check of the stored encrypted data (docs/DATA_ENCRYPTION_MIGRATION.md, "Startup checks").
//
//   - A value already encrypted in the database must decrypt with the configured keys. If it was made with a key
//     that isn't configured, the server refuses to start: running on would write new data under another key and
//     leave the old data unreadable to it.
//   - Plain text left from before the migration is only reported, so it is clear the migration is still to run.
//
// Reads one document per field at most (with a time limit), never logs a value.
import mongoose from 'mongoose';
import { ENCRYPTED_FIELDS, type EncryptedCollection } from '../config/dataEncryption.ts';
import { forEachLeaf } from '../utils/dottedPaths.ts';
import { DataEncryptionError, decryptValue, looksEncrypted } from './dataEncryption.ts';

const TIME_LIMIT_MS = 5000;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Non-empty text that isn't encrypted and isn't a marker meant to stay readable. */
const plainPattern = (spec: EncryptedCollection) => `^(?!enc:${(spec.plainValues ?? []).map((v) => `|${escape(v)}$`).join('')}).+`;

export interface StoredEncryptionStatus {
  /** Encrypted values that were sampled and decrypted. */
  verified: number;
  /** Collections that still hold plain-text personal data (the migration is still to run). */
  plainLeft: string[];
  /** Sampled values that failed their integrity check (damaged records: see the migration report). */
  damaged: number;
}

export const checkStoredEncryption = async (): Promise<StoredEncryptionStatus> => {
  const db = mongoose.connection.db;
  const status: StoredEncryptionStatus = { verified: 0, plainLeft: [], damaged: 0 };
  if (!db) return status;

  for (const [name, spec] of Object.entries(ENCRYPTED_FIELDS) as [string, EncryptedCollection][]) {
    const collection = db.collection(mongoose.models[spec.model]?.collection.collectionName ?? name);
    for (const path of spec.paths) {
      const segments = path.split('.');
      const sample = await collection
        .findOne({ [path]: { $regex: '^enc:' } }, { projection: { [segments[0]]: 1 }, maxTimeMS: TIME_LIMIT_MS })
        .catch(() => null);
      if (sample) {
        let checked = false;
        forEachLeaf(sample, segments, (holder, key) => {
          const value = holder[key];
          if (checked || !looksEncrypted(value)) return;
          checked = true;
          try {
            decryptValue(value);
            status.verified++;
          } catch (err) {
            // The wrong key: stop. A single damaged value: the server can run, the migration report names it.
            if (err instanceof DataEncryptionError && err.code === 'UNKNOWN_KEY') throw err;
            status.damaged++;
          }
        });
      }
      if (!status.plainLeft.includes(name)) {
        const plain = await collection
          .findOne({ [path]: { $regex: plainPattern(spec) } }, { projection: { _id: 1 }, maxTimeMS: TIME_LIMIT_MS })
          .catch(() => null);
        if (plain) status.plainLeft.push(name);
      }
    }
  }
  return status;
};
