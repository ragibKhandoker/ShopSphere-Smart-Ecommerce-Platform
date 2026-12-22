// Mongoose plugin: the fields listed in config/dataEncryption.ts are encrypted in MongoDB and plain text everywhere
// else (docs/DATA_ENCRYPTION_MIGRATION.md, "How the application reads and writes them").
//
//   reading    documents are decrypted as they are loaded (init); .lean() results and aggregate() results are
//              decrypted after the query. Plain text from before the migration is returned as it is.
//   writing    save() encrypts the changed fields just before the write and puts the plain text back afterwards,
//              so validation, isModified() and the rest of the request see plain values. updateOne/updateMany/
//              findOneAndUpdate/replaceOne/findOneAndReplace and bulkWrite updates are encrypted before they run.
//   lookups    a keyed hash of the phone number (phoneLookup) is kept up to date for the admin's search.
//
// Limits (all documented): a query can't match an encrypted field by its value (use the lookup hash), distinct()
// on one returns encrypted values, update validators (runValidators) see the encrypted text, and insertMany() /
// bulkWrite insertOne aren't supported on these models (they validate after encrypting): use create().
import type mongoose from 'mongoose';
import { ENCRYPTED_FIELDS, type EncryptedCollection, type EncryptedCollectionName } from '../../config/dataEncryption.ts';
import { decryptValue, encryptValue, isEncryptedValue, lookupHash } from '../../services/dataEncryption.ts';
import { forEachLeaf, walkStrings } from '../../utils/dottedPaths.ts';

type Holder = Record<string, unknown>;
type Restore = [holder: Holder, key: string, plain: unknown][];
const RESTORE = Symbol('encryptedFields.restore');

export class EncryptedInsertError extends Error {
  constructor(model: string, how: string) {
    super(`${how} isn't supported on ${model}, which has encrypted fields: use Model.create() (docs/DATA_ENCRYPTION_MIGRATION.md)`);
    this.name = 'EncryptedInsertError';
  }
}

const segmentsOf = (spec: EncryptedCollection) => spec.paths.map((p) => ({ path: p, segments: p.split('.') }));

/** Plain, non-empty text that isn't a marker meant to stay readable. */
const shouldEncrypt = (spec: EncryptedCollection, value: unknown): value is string =>
  typeof value === 'string' && value !== '' && !isEncryptedValue(value) && !spec.plainValues?.includes(value);

/** Decrypts the encrypted fields of a document, a lean object or a raw MongoDB document, in place. */
export const decryptFields = (spec: EncryptedCollection, target: unknown) => {
  if (!target || typeof target !== 'object') return;
  for (const { segments } of segmentsOf(spec)) {
    forEachLeaf(target, segments, (holder, key) => {
      const value = holder[key];
      if (isEncryptedValue(value)) holder[key] = decryptValue(value);
    });
  }
};

const decryptResult = (spec: EncryptedCollection, res: unknown) => {
  if (!res || typeof res !== 'object') return;
  if (Array.isArray(res)) {
    for (const r of res) decryptFields(spec, r);
    return;
  }
  // includeResultMetadata / rawResult: { value, ok, lastErrorObject }
  const raw = res as { value?: unknown; lastErrorObject?: unknown };
  if ('lastErrorObject' in raw && 'value' in raw) decryptFields(spec, raw.value);
  else decryptFields(spec, res);
};

// ---------- Updates ----------

/** a.0.b, a.$.b, a.$[].b, a.$[x].b → a.b: the path as the schema knows it. */
const schemaPath = (key: string) =>
  key
    .split('.')
    .filter((s) => !/^\d+$/.test(s) && !s.startsWith('$'))
    .join('.');

const isPlainObject = (v: unknown): v is Holder => {
  if (!v || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/** Copies plain objects and arrays (not ObjectIds, Dates or documents), so the caller's objects aren't changed. */
const copyTree = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(copyTree);
  if (isPlainObject(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, copyTree(x)]));
  const doc = v as { toObject?: (o: object) => unknown; $__?: unknown } | null;
  if (doc && typeof doc === 'object' && doc.$__ && typeof doc.toObject === 'function') return copyTree(doc.toObject({ depopulate: true }));
  return v;
};

/**
 * Encrypts the encrypted fields an assignment object ($set, $setOnInsert, $push, a replacement) writes.
 * Returns the source values of lookup fields it saw, so their hashes can be written as well.
 */
const encryptAssignments = (spec: EncryptedCollection, assignments: Holder) => {
  const lookupSources: Record<string, unknown> = {};
  for (const key of Object.keys(assignments)) {
    const path = schemaPath(key);
    for (const lookup of spec.lookups ?? []) if (path === lookup.source && key === lookup.source) lookupSources[lookup.source] = assignments[key];
    for (const target of spec.paths) {
      if (target === path) {
        const value = assignments[key];
        if (shouldEncrypt(spec, value)) assignments[key] = encryptValue(value);
        else if (isPlainObject(value) && Array.isArray(value.$each)) {
          assignments[key] = { ...value, $each: value.$each.map((v: unknown) => (shouldEncrypt(spec, v) ? encryptValue(v) : v)) };
        }
      } else if (target.startsWith(`${path}.`)) {
        const rest = target.slice(path.length + 1).split('.');
        assignments[key] = copyTree(assignments[key]);
        const value = assignments[key];
        const roots = isPlainObject(value) && Array.isArray(value.$each) ? value.$each : [value];
        for (const root of roots) {
          forEachLeaf(root, rest, (holder, leaf) => {
            if (shouldEncrypt(spec, holder[leaf])) holder[leaf] = encryptValue(holder[leaf] as string);
          });
        }
      }
    }
  }
  return lookupSources;
};

const ASSIGNING = ['$set', '$setOnInsert', '$push', '$addToSet'];

/** A new update object with the encrypted fields encrypted and lookup hashes added; the original is left alone. */
export const encryptUpdate = (spec: EncryptedCollection, update: unknown, { replacement = false } = {}): unknown => {
  if (!isPlainObject(update)) return update;
  if (replacement) {
    const doc = copyTree(update) as Holder;
    const sources = encryptAssignments(spec, doc);
    for (const lookup of spec.lookups ?? []) {
      if (!(lookup.source in sources)) continue;
      const hash = lookupOf(lookup, sources[lookup.source]);
      if (hash) doc[lookup.field] = hash;
      else delete doc[lookup.field];
    }
    return doc;
  }

  // Operators are copied one level deep (their values are copied where they are encrypted). Top-level fields
  // without an operator are a $set, as Mongoose treats them.
  const next: Holder = {};
  const implicit: Holder = {};
  for (const [key, value] of Object.entries(update)) {
    if (key.startsWith('$')) next[key] = isPlainObject(value) ? { ...value } : value;
    else implicit[key] = value;
  }
  if (Object.keys(implicit).length) next.$set = { ...(next.$set as Holder | undefined), ...implicit };

  for (const op of ASSIGNING) {
    if (!isPlainObject(next[op])) continue;
    const sources = encryptAssignments(spec, next[op] as Holder);
    if (op !== '$set' && op !== '$setOnInsert') continue;
    for (const lookup of spec.lookups ?? []) {
      if (!(lookup.source in sources)) continue;
      const hash = lookupOf(lookup, sources[lookup.source]);
      if (hash) (next[op] as Holder)[lookup.field] = hash;
      else next.$unset = { ...(next.$unset as Holder | undefined), [lookup.field]: 1 };
    }
  }
  // Removing the field removes its hash too.
  if (isPlainObject(next.$unset)) {
    for (const lookup of spec.lookups ?? []) if (lookup.source in next.$unset) next.$unset[lookup.field] = 1;
  }
  return next;
};

const lookupOf = (lookup: NonNullable<EncryptedCollection['lookups']>[number], value: unknown): string | null => {
  const plain = isEncryptedValue(value) ? decryptValue(value) : value;
  if (typeof plain !== 'string' || !plain) return null;
  const normalized = lookup.normalize(plain);
  return normalized ? lookupHash(normalized) : null;
};

// ---------- save() ----------

type Doc = mongoose.Document & { $locals: Record<string | symbol, unknown> };

const encryptForSave = (spec: EncryptedCollection, doc: Doc) => {
  // Lookup hashes first, from the plain text.
  for (const lookup of spec.lookups ?? []) {
    if (!doc.isNew && !doc.isModified(lookup.source)) continue;
    const hash = lookupOf(lookup, doc.get(lookup.source));
    if (hash) doc.set(lookup.field, hash);
    else if (!doc.isNew) doc.set(lookup.field, undefined);
  }
  // Written straight into the document's values (not through set()), so change tracking stays as it was:
  // only fields that are being saved anyway are encrypted, and put back once the write is done.
  const restore: Restore = [];
  for (const { segments } of segmentsOf(spec)) {
    forEachLeaf(doc, segments, (holder, key, concrete) => {
      const value = holder[key];
      if (!shouldEncrypt(spec, value)) return;
      if (!doc.isNew && !doc.isModified(concrete)) return;
      holder[key] = encryptValue(value);
      restore.push([holder, key, value]);
    });
  }
  doc.$locals[RESTORE] = restore;
};

const restorePlain = (doc: Doc | null | undefined) => {
  const restore = doc?.$locals?.[RESTORE] as Restore | undefined;
  if (!restore) return;
  for (const [holder, key, plain] of restore) holder[key] = plain;
  delete doc!.$locals[RESTORE];
};

// ---------- The plugin ----------

const QUERY_READS: mongoose.MongooseQueryMiddleware[] = ['find', 'findOne', 'findOneAndUpdate', 'findOneAndDelete', 'findOneAndReplace'];
const QUERY_UPDATES: mongoose.MongooseQueryMiddleware[] = ['updateOne', 'updateMany', 'findOneAndUpdate'];
const QUERY_REPLACES: mongoose.MongooseQueryMiddleware[] = ['replaceOne', 'findOneAndReplace'];

type BulkOp = Record<string, { update?: unknown; replacement?: unknown } | undefined>;

export const encryptedFieldsPlugin = (schema: mongoose.Schema, { collection }: { collection: EncryptedCollectionName }) => {
  const spec: EncryptedCollection = ENCRYPTED_FIELDS[collection];

  // Reading.
  schema.post('init', function (this: Doc) {
    decryptFields(spec, this);
  });
  schema.post(QUERY_READS, function (res: unknown) {
    decryptResult(spec, res);
  });
  // Pipelines can rename and reshape fields: any value in the encrypted format is decrypted, wherever it is.
  schema.post('aggregate', function (res: unknown) {
    walkStrings(res, (value) => (isEncryptedValue(value) ? decryptValue(value) : value));
  });

  // Writing.
  schema.pre('save', function (this: Doc) {
    encryptForSave(spec, this);
  });
  schema.post('save', function (this: Doc) {
    restorePlain(this);
  });
  // A failed save puts the plain text back as well (three parameters make it Mongoose's error handler).
  const restoreOnError: mongoose.ErrorHandlingMiddlewareFunction<Doc> = function (error, _doc, next) {
    restorePlain(this);
    next(error);
  };
  schema.post('save', restoreOnError);
  schema.pre(QUERY_UPDATES, function (this: mongoose.Query<unknown, unknown>) {
    const update = this.getUpdate();
    if (update) this.setUpdate(encryptUpdate(spec, update) as mongoose.UpdateQuery<unknown>);
  });
  schema.pre(QUERY_REPLACES, function (this: mongoose.Query<unknown, unknown>) {
    const update = this.getUpdate();
    if (update) this.setUpdate(encryptUpdate(spec, update, { replacement: true }) as mongoose.UpdateQuery<unknown>);
  });
  schema.pre('insertMany', function () {
    throw new EncryptedInsertError(spec.model, 'insertMany()');
  });
  schema.pre('bulkWrite', function (ops) {
    for (const op of ops as unknown as BulkOp[]) {
      if (op.insertOne) throw new EncryptedInsertError(spec.model, 'bulkWrite insertOne');
      for (const kind of ['updateOne', 'updateMany'] as const) {
        const body = op[kind];
        if (body?.update) op[kind] = { ...body, update: encryptUpdate(spec, body.update) };
      }
      const replace = op.replaceOne;
      if (replace?.replacement) op.replaceOne = { ...replace, replacement: encryptUpdate(spec, replace.replacement, { replacement: true }) };
    }
  });
};
