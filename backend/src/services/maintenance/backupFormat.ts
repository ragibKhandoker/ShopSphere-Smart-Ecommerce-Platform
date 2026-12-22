// The backup file (docs/DATABASE_MAINTENANCE.md, "Backup format"): one file per backup, written and read as a stream,
// so a large database never has to fit in memory.
//
//   bytes 0-3   "SSBK"         bytes 4   format version (1)      byte 5   flags (bit 0: encrypted)
//   bytes 6-17  IV (encrypted files only)
//   then        gzip of the lines below, AES-256-GCM encrypted when flagged
//   last 16     GCM authentication tag (encrypted files only): any change to the file is detected
//
// The lines (after gunzip):
//   #{"type":"header", format, version, backupId, createdAt, collections: [...], ...}
//   #{"type":"collection", name, indexes: [...], options: {...}}   then one line per document: canonical Extended JSON,
//                                                                  so ObjectIds, dates, decimals and binary data come
//                                                                  back exactly as they were
//   #{"type":"end", documents, counts: {collection: n}}           written last: a cut-off file has no end line

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import mongoose from 'mongoose';

export const { EJSON } = mongoose.mongo.BSON;

const MAGIC = Buffer.from('SSBK');
const VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface BackupHeader {
  type: 'header';
  format: 'shopsphere-backup';
  version: number;
  backupId: string;
  createdAt: string;
  backupType: 'full' | 'selective';
  collections: string[];
  appVersion: string;
  mongoVersion: string | null;
  consistency: 'snapshot' | 'best-effort';
}

export interface CollectionHeader {
  type: 'collection';
  name: string;
  /** Index specs as listIndexes gives them (without _id_), Extended JSON. */
  indexes: Record<string, unknown>[];
  options: Record<string, unknown>;
}

export interface EndLine {
  type: 'end';
  documents: number;
  counts: Record<string, number>;
}

export interface CollectionSource {
  header: CollectionHeader;
  documents: AsyncIterable<unknown>;
}

export interface WriteResult {
  sizeBytes: number;
  sha256: string;
  documents: number;
  counts: Record<string, number>;
}

/** Hashes what goes through it and counts the bytes. */
class Tap extends Transform {
  hash = createHash('sha256');
  bytes = 0;
  private prefix: Buffer;
  constructor(prefix: Buffer) {
    super();
    this.prefix = prefix;
  }
  _transform(chunk: Buffer, _enc: BufferEncoding, done: (error?: Error | null) => void) {
    if (this.prefix.length) {
      this.update(this.prefix);
      this.push(this.prefix);
      this.prefix = Buffer.alloc(0);
    }
    this.update(chunk);
    this.push(chunk);
    done();
  }
  _flush(done: (error?: Error | null) => void) {
    if (this.prefix.length) {
      this.update(this.prefix);
      this.push(this.prefix);
    }
    done();
  }
  update(buf: Buffer) {
    this.hash.update(buf);
    this.bytes += buf.length;
  }
}

/**
 * Writes the backup to `file` (owner-only permissions). `onDocuments` is called every 1000 documents, and may throw
 * to stop. Returns size, checksum and counts. On any error the partial file is removed.
 */
export const writeBackupFile = async (
  file: string,
  { header, sources, key, onDocuments }: { header: BackupHeader; sources: CollectionSource[]; key: Buffer | null; onDocuments?: (done: number, collection: string) => Promise<void> },
): Promise<WriteResult> => {
  const counts: Record<string, number> = {};
  let documents = 0;

  async function* lines() {
    let buffer = `#${JSON.stringify(header)}\n`;
    for (const { header: ch, documents: docs } of sources) {
      buffer += `#${JSON.stringify({ ...ch, indexes: ch.indexes.map((i) => EJSON.serialize(i)), options: EJSON.serialize(ch.options) })}\n`;
      counts[ch.name] = 0;
      for await (const doc of docs) {
        buffer += `${EJSON.stringify(doc as Record<string, unknown>, { relaxed: false })}\n`;
        counts[ch.name] += 1;
        documents += 1;
        if (buffer.length > 256 * 1024) {
          yield buffer;
          buffer = '';
        }
        if (documents % 1000 === 0 && onDocuments) await onDocuments(documents, ch.name);
      }
    }
    buffer += `#${JSON.stringify({ type: 'end', documents, counts } satisfies EndLine)}\n`;
    yield buffer;
  }

  const iv = key ? randomBytes(IV_BYTES) : null;
  const prefix = Buffer.concat([MAGIC, Buffer.from([VERSION, key ? 1 : 0]), iv ?? Buffer.alloc(0)]);
  const tap = new Tap(prefix);
  const cipher = key && iv ? createCipheriv('aes-256-gcm', key, iv) : null;
  const out = fs.createWriteStream(file, { mode: 0o600 });
  try {
    const stages = [Readable.from(lines()), zlib.createGzip({ level: 6 }), ...(cipher ? [cipher] : []), tap, out] as const;
    await pipeline(...(stages as unknown as [NodeJS.ReadableStream, NodeJS.WritableStream]));
    if (cipher) {
      const tag = cipher.getAuthTag();
      tap.update(tag);
      await fsp.appendFile(file, tag);
    }
    return { sizeBytes: tap.bytes, sha256: tap.hash.digest('hex'), documents, counts };
  } catch (err) {
    await fsp.rm(file, { force: true }).catch(() => {});
    throw err;
  }
};

export const sha256File = async (file: string) => {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
};

export class BackupFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupFormatError';
  }
}

/** Reads the fixed header: whether the file is a backup at all, and whether it is encrypted. */
export const readPrefix = async (file: string) => {
  const handle = await fsp.open(file, 'r');
  try {
    const { size } = await handle.stat();
    const head = Buffer.alloc(6 + IV_BYTES);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    if (bytesRead < 6 || !head.subarray(0, 4).equals(MAGIC)) throw new BackupFormatError('Not a ShopSphere backup file');
    if (head[4] !== VERSION) throw new BackupFormatError(`Unsupported backup format version ${head[4]}`);
    const encrypted = (head[5] & 1) === 1;
    if (!encrypted) return { size, encrypted, iv: null, tag: null, bodyStart: 6, bodyEnd: size };
    if (size < 6 + IV_BYTES + TAG_BYTES) throw new BackupFormatError('The backup file is cut off');
    const tag = Buffer.alloc(TAG_BYTES);
    await handle.read(tag, 0, TAG_BYTES, size - TAG_BYTES);
    return { size, encrypted, iv: head.subarray(6, 6 + IV_BYTES), tag, bodyStart: 6 + IV_BYTES, bodyEnd: size - TAG_BYTES };
  } finally {
    await handle.close();
  }
};

export type BackupLine = { kind: 'header'; header: BackupHeader } | { kind: 'collection'; header: CollectionHeader } | { kind: 'document'; line: string } | { kind: 'end'; end: EndLine };

/**
 * The file's lines, in order. Decrypts (the authentication tag is checked when the stream ends: a changed file
 * throws there) and gunzips as it goes. Throws BackupFormatError for a file that isn't a valid backup.
 */
export async function* readBackupFile(file: string, key: Buffer | null): AsyncGenerator<BackupLine> {
  const prefix = await readPrefix(file);
  if (prefix.encrypted && !key) throw new BackupFormatError('The backup is encrypted and BACKUP_ENCRYPTION_KEY is not set');
  const raw = fs.createReadStream(file, { start: prefix.bodyStart, end: prefix.bodyEnd - 1 });
  let body: NodeJS.ReadableStream = raw;
  if (prefix.encrypted) {
    const decipher = createDecipheriv('aes-256-gcm', key!, prefix.iv!);
    decipher.setAuthTag(prefix.tag!);
    body = raw.pipe(decipher);
    raw.on('error', (e) => decipher.destroy(e));
  }
  const gunzip = zlib.createGunzip();
  (body as NodeJS.ReadableStream & { on: (e: string, f: (err: Error) => void) => void }).on('error', (e: Error) => gunzip.destroy(e));
  body.pipe(gunzip);
  // Async iteration of the stream (not readline): an error anywhere upstream rejects the loop instead of hanging it.
  async function* splitLines() {
    let rest = '';
    const decoder = new StringDecoder('utf8');
    for await (const chunk of gunzip as AsyncIterable<Buffer>) {
      rest += decoder.write(chunk);
      let at;
      while ((at = rest.indexOf('\n')) !== -1) {
        yield rest.slice(0, at);
        rest = rest.slice(at + 1);
      }
    }
    rest += decoder.end();
    if (rest) yield rest;
  }
  const lines = splitLines();
  let first = true;
  try {
    for await (const line of lines) {
      if (!line) continue;
      if (line.startsWith('#')) {
        let control: { type?: string };
        try {
          control = JSON.parse(line.slice(1));
        } catch {
          throw new BackupFormatError('A control line of the backup is damaged');
        }
        if (first && control.type !== 'header') throw new BackupFormatError('The backup has no header');
        first = false;
        if (control.type === 'header') yield { kind: 'header', header: control as BackupHeader };
        else if (control.type === 'collection') {
          const c = control as CollectionHeader;
          yield {
            kind: 'collection',
            header: { ...c, indexes: c.indexes.map((i) => EJSON.deserialize(i, { relaxed: false }) as Record<string, unknown>), options: EJSON.deserialize(c.options, { relaxed: false }) as Record<string, unknown> },
          };
        } else if (control.type === 'end') yield { kind: 'end', end: control as EndLine };
        else throw new BackupFormatError(`Unknown line in the backup: ${String(control.type).slice(0, 20)}`);
      } else {
        if (first) throw new BackupFormatError('The backup has no header');
        yield { kind: 'document', line };
      }
    }
  } catch (err) {
    if (err instanceof BackupFormatError) throw err;
    const code = (err as NodeJS.ErrnoException).code;
    const message = (err as Error).message || '';
    if (/auth|unable to authenticate/i.test(message)) throw new BackupFormatError('The backup file was changed or the encryption key is wrong');
    if (code === 'Z_DATA_ERROR' || code === 'Z_BUF_ERROR' || /unexpected end|incorrect header/i.test(message)) throw new BackupFormatError('The backup file is damaged or cut off');
    throw err;
  }
}

export const parseDocument = (line: string) => EJSON.parse(line, { relaxed: false }) as Record<string, unknown>;
