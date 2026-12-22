// Personal data encryption (docs/DATA_ENCRYPTION_MIGRATION.md): the AES-256-GCM service, the model plugin that
// keeps the application on plain text, the migration of existing data, and the API around it.
//
//   npm test
//
// In-memory MongoDB and a stub mailer. The key comes from test/useProjectTemp.ts (random per run).

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
});
delete process.env.CLIENT_URL;
delete process.env.DATA_ENCRYPTION_PREVIOUS_KEYS;

mock.module(new URL('../src/config/mailer.ts', import.meta.url).href, {
  namedExports: { sendMail: async () => {}, isMailConfigured: () => true, verifyMailer: async () => true },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: EncryptionMigrationRun } = await import('../src/models/EncryptionMigrationRun.ts');
const { DataEncryptionConfigError, dataEncryptionKeys, parseDataKey, phoneLookupKey } = await import('../src/config/dataEncryption.ts');
const enc = await import('../src/services/dataEncryption.ts');
const { EncryptedInsertError } = await import('../src/models/plugins/encryptedFields.ts');
const { runEncryptionMigration, MigrationLockedError, STALE_RUN_MS } = await import('../src/services/encryptionMigration.ts');
const { checkStoredEncryption } = await import('../src/services/dataEncryptionStatus.ts');

// ---------- Helpers ----------

const KEY = process.env.DATA_ENCRYPTION_KEY!;
const newKey = () => crypto.randomBytes(32).toString('base64');
/** Runs `fn` with other keys, then puts the test key back. */
const withKeys = async <T>(current: string | undefined, previous: string | undefined, fn: () => T | Promise<T>) => {
  const saved = { current: process.env.DATA_ENCRYPTION_KEY, previous: process.env.DATA_ENCRYPTION_PREVIOUS_KEYS };
  const set = (name: string, v: string | undefined) => (v === undefined ? delete process.env[name] : (process.env[name] = v));
  set('DATA_ENCRYPTION_KEY', current);
  set('DATA_ENCRYPTION_PREVIOUS_KEYS', previous);
  try {
    return await fn();
  } finally {
    set('DATA_ENCRYPTION_KEY', saved.current);
    set('DATA_ENCRYPTION_PREVIOUS_KEYS', saved.previous);
  }
};

const PASSWORD = 'Secret123';
const ADDRESS = { fullName: 'Rahim Ahmed', phone: '01712345678', street: 'House 12, Road 5, Dhanmondi', city: 'Dhaka', state: 'Dhaka', postalCode: '1209', country: 'Bangladesh' };
const raw = (id: unknown) => User.collection.findOne({ _id: id as mongoose.Types.ObjectId }) as Promise<Record<string, any>>;
const rawOrder = (id: unknown) => Order.collection.findOne({ _id: id as mongoose.Types.ObjectId }) as Promise<Record<string, any>>;
const isToken = (v: unknown) => enc.isEncryptedValue(v);
const noTokens = (body: unknown) => assert.doesNotMatch(JSON.stringify(body), /enc:v1:/, 'no encrypted value reaches the response');

/** A minimal order straight into the collection: the migration and the plugin only look at shippingAddress. */
const insertRawOrder = async (shippingAddress: Record<string, unknown>) =>
  (await Order.collection.insertOne({ orderNumber: `T-${crypto.randomUUID()}`, shippingAddress, status: 'placed', items: [], createdAt: new Date() } as never)).insertedId;

let mongod: MongoMemoryServer;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User.init(), Order.init(), EncryptionMigrationRun.init()]);
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([User.collection.deleteMany({}), Order.collection.deleteMany({}), EncryptionMigrationRun.collection.deleteMany({})]);
});

// ---------- The encryption service ----------

describe('encryption service', () => {
  it('round-trips text, including non-ASCII', () => {
    for (const text of ['01712345678', 'বাড়ি ১২, রোড ৫, ধানমন্ডি', 'x'.repeat(2000), ' spaced ']) {
      const token = enc.encryptValue(text);
      assert.ok(isToken(token));
      assert.equal(enc.decryptValue(token), text);
      assert.ok(!token.includes(text.trim()), 'the text is not visible in the stored value');
    }
  });

  it('uses a new random IV for every value', () => {
    const tokens = Array.from({ length: 200 }, () => enc.encryptValue('same text'));
    assert.equal(new Set(tokens).size, tokens.length);
    assert.equal(new Set(tokens.map((t) => t.split(':')[3])).size, tokens.length, 'IVs are unique');
    assert.ok(tokens.every((t) => enc.decryptValue(t) === 'same text'));
  });

  it('recognises its format strictly: plain text is never taken for an encrypted value', () => {
    const token = enc.encryptValue('01712345678');
    assert.equal(enc.isEncryptedValue(token), true);
    for (const plain of ['01712345678', '', 'enc:', 'enc:v1:', 'enc:v1:zzzzzzzz:a:b:c', 'House 1, enc:v1 road', token.slice(0, -1) + '!']) {
      assert.equal(enc.isEncryptedValue(plain), false, plain);
    }
    assert.equal(enc.looksEncrypted('enc:v1:broken'), true, 'damaged values are still recognised as not plain');
    assert.equal(enc.keyIdOf(token), enc.currentKeyId());
  });

  it('detects any change to the ciphertext, the tag or the IV', () => {
    const token = enc.encryptValue('House 12, Road 5');
    const parts = token.split(':');
    const flip = (s: string) => (s[0] === 'A' ? 'B' : 'A') + s.slice(1);
    for (const index of [3, 4, 5]) {
      const changed = [...parts];
      changed[index] = flip(changed[index]);
      assert.throws(() => enc.decryptValue(changed.join(':')), (err: { code?: string }) => err.code === 'TAMPERED');
    }
    assert.throws(() => enc.decryptValue('enc:v1:nope'), (err: { code?: string }) => err.code === 'MALFORMED');
  });

  it('never puts the value, the key or the tag in an error message', () => {
    const token = enc.encryptValue('01799999999');
    const tag = token.split(':')[4];
    const broken = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA');
    try {
      enc.decryptValue(broken);
      assert.fail('should throw');
    } catch (err) {
      const message = (err as Error).message;
      assert.ok(!message.includes('01799999999') && !message.includes(tag) && !message.includes(KEY));
    }
  });

  it('refuses a value encrypted with a key that is not configured, and reads it with the previous keys', async () => {
    const oldKey = newKey();
    const token = await withKeys(oldKey, undefined, () => enc.encryptValue('01711111111'));
    await withKeys(newKey(), undefined, () => assert.throws(() => enc.decryptValue(token), (err: { code?: string }) => err.code === 'UNKNOWN_KEY'));
    await withKeys(newKey(), oldKey, () => {
      assert.equal(enc.decryptValue(token), '01711111111');
      assert.equal(enc.needsRotation(token), true);
      assert.equal(enc.needsRotation(enc.encryptValue('x')), false);
    });
  });

  it('rejects missing, short, malformed and placeholder keys', async () => {
    assert.throws(() => dataEncryptionKeys({}), DataEncryptionConfigError);
    assert.throws(() => dataEncryptionKeys({ DATA_ENCRYPTION_KEY: '   ' }), DataEncryptionConfigError);
    for (const bad of ['short', 'a'.repeat(63), crypto.randomBytes(16).toString('base64'), crypto.randomBytes(33).toString('base64'), '0'.repeat(64), Buffer.alloc(32, 7).toString('base64'), '!!!!' + 'a'.repeat(40)]) {
      assert.throws(() => parseDataKey(bad, 'DATA_ENCRYPTION_KEY'), DataEncryptionConfigError, bad);
    }
    assert.equal(parseDataKey(crypto.randomBytes(32).toString('hex'), 'K').length, 32);
    assert.equal(parseDataKey(crypto.randomBytes(32).toString('base64url'), 'K').length, 32);
    assert.throws(() => dataEncryptionKeys({ DATA_ENCRYPTION_KEY: KEY, DATA_ENCRYPTION_PREVIOUS_KEYS: 'nope' }), DataEncryptionConfigError);
    // The message names the variable, never its value.
    try {
      parseDataKey('my-secret-attempt', 'DATA_ENCRYPTION_KEY');
    } catch (err) {
      assert.ok(!(err as Error).message.includes('my-secret-attempt'));
    }
    await withKeys(undefined, undefined, () => assert.throws(() => enc.assertDataEncryptionReady(), (err: { code?: string }) => err.code === 'NOT_CONFIGURED'));
    await withKeys('0'.repeat(64), undefined, () => assert.throws(() => enc.encryptValue('x'), (err: { code?: string }) => err.code === 'NOT_CONFIGURED'));
    assert.equal(enc.assertDataEncryptionReady().keyId, enc.currentKeyId());
  });

  it('makes lookup hashes that match any way of writing the same number', () => {
    assert.equal(phoneLookupKey('01712-345678'), phoneLookupKey('+880 1712 345678'));
    assert.equal(phoneLookupKey('12345'), null);
    assert.equal(enc.lookupHash('1712345678'), enc.lookupHash('1712345678'));
    assert.notEqual(enc.lookupHash('1712345678'), enc.lookupHash('1712345679'));
    assert.ok(!enc.lookupHash('1712345678').includes('1712345678'));
  });
});

// ---------- The models ----------

const createUser = (extra: Record<string, unknown> = {}) =>
  User.create({ name: 'Rahim Ahmed', email: `u${crypto.randomUUID()}@example.com`, password: PASSWORD, phone: '01712345678', dateOfBirth: '1995-05-17', addresses: [{ ...ADDRESS, isDefault: true }], ...extra });

describe('models: encrypted in MongoDB, plain text in the application', () => {
  it('stores the personal fields encrypted, with the phone lookup hash', async () => {
    const user = await createUser();
    const stored = await raw(user._id);
    assert.ok(isToken(stored.phone) && isToken(stored.dateOfBirth));
    assert.ok(isToken(stored.addresses[0].phone) && isToken(stored.addresses[0].street));
    // Fields that stay readable: searched, grouped or public.
    assert.equal(stored.name, 'Rahim Ahmed');
    assert.equal(stored.addresses[0].fullName, 'Rahim Ahmed');
    assert.equal(stored.addresses[0].city, 'Dhaka');
    assert.equal(stored.addresses[0].postalCode, '1209');
    assert.match(stored.password, /^\$2[aby]\$/, 'the password stays a bcrypt hash');
    assert.equal(stored.phoneLookup, enc.lookupHash('1712345678'));
    // The document that was saved still holds plain text, unchanged.
    assert.equal(user.phone, '01712345678');
    assert.equal(user.addresses[0].street, ADDRESS.street);
    assert.equal(user.isModified(), false);
  });

  it('reads plain text through documents, lean queries, aggregate and JSON', async () => {
    const { _id } = await createUser();
    const doc = await User.findById(_id);
    assert.equal(doc!.phone, '01712345678');
    assert.equal(doc!.dateOfBirth, '1995-05-17');
    assert.equal(doc!.addresses[0].phone, ADDRESS.phone);
    const lean = (await User.findById(_id).lean()) as Record<string, any>;
    assert.equal(lean.addresses[0].street, ADDRESS.street);
    const [agg] = await User.aggregate([{ $match: { _id } }, { $project: { tel: '$phone', first: { $first: '$addresses' } } }]);
    assert.equal(agg.tel, '01712345678');
    assert.equal(agg.first.street, ADDRESS.street);
    const json = doc!.toJSON() as Record<string, unknown>;
    assert.equal(json.phone, '01712345678');
    assert.equal('phoneLookup' in json, false);
    noTokens(json);
    const updated = (await User.findOneAndUpdate({ _id }, { $set: { name: 'Rahim A.' } }, { returnDocument: 'after' }).lean()) as Record<string, any>;
    assert.equal(updated.phone, '01712345678');
  });

  it('re-encrypts only what changed, and change tracking sees plain values', async () => {
    const { _id } = await createUser();
    const before = await raw(_id);
    const doc = await User.findById(_id);
    doc!.set({ phone: '01712345678', name: 'Rahim' });
    assert.equal(doc!.isModified('phone'), false, 'the same number is not a change');
    doc!.addresses[0].isDefault = true;
    doc!.addresses[0].street = 'House 99, Road 1';
    await doc!.save();
    const after_ = await raw(_id);
    assert.equal(after_.phone, before.phone, 'unchanged fields are not rewritten');
    assert.equal(after_.addresses[0].phone, before.addresses[0].phone);
    assert.notEqual(after_.addresses[0].street, before.addresses[0].street);
    assert.equal(enc.decryptValue(after_.addresses[0].street), 'House 99, Road 1');
    doc!.addresses.push({ ...ADDRESS, phone: '01811111111', street: 'Second street' });
    await doc!.save();
    const third = await raw(_id);
    assert.ok(third.addresses.every((a: { phone: string; street: string }) => isToken(a.phone) && isToken(a.street)));
    assert.equal(doc!.addresses[1].phone, '01811111111');
  });

  it('keeps empty values empty and validation working on plain text', async () => {
    const user = await createUser({ phone: '', dateOfBirth: '', addresses: [] });
    const stored = await raw(user._id);
    assert.equal(stored.phone, '');
    assert.equal(stored.dateOfBirth, '');
    assert.equal(stored.phoneLookup, undefined);
    await assert.rejects(createUser({ addresses: [{ ...ADDRESS, street: 'x'.repeat(201) }] }), { name: 'ValidationError' });
  });

  it('encrypts updates and keeps the lookup hash in step', async () => {
    const { _id } = await createUser();
    await User.updateOne({ _id }, { $set: { phone: '01999999999', 'addresses.0.street': 'New street 1' } });
    let stored = await raw(_id);
    assert.equal(enc.decryptValue(stored.phone), '01999999999');
    assert.equal(enc.decryptValue(stored.addresses[0].street), 'New street 1');
    assert.equal(stored.phoneLookup, enc.lookupHash('1999999999'));
    await User.updateOne({ _id }, { $push: { addresses: { ...ADDRESS, street: 'Pushed street' } } });
    stored = await raw(_id);
    assert.equal(enc.decryptValue(stored.addresses[1].street), 'Pushed street');
    await User.updateOne({ _id }, { phone: '' });
    stored = await raw(_id);
    assert.equal(stored.phone, '');
    assert.equal(stored.phoneLookup, undefined);
    await User.bulkWrite([{ updateOne: { filter: { _id }, update: { $set: { dateOfBirth: '1990-01-01' } } } }]);
    assert.equal(enc.decryptValue((await raw(_id)).dateOfBirth), '1990-01-01');
  });

  it('reads plain text stored before the migration as it is', async () => {
    const { insertedId } = await User.collection.insertOne({ name: 'Old Account', email: 'old@example.com', phone: '01700000001', dateOfBirth: '1980-01-01', addresses: [{ ...ADDRESS, _id: new mongoose.Types.ObjectId() }], role: 'customer' } as never);
    const doc = await User.findById(insertedId);
    assert.equal(doc!.phone, '01700000001');
    doc!.name = 'Old Account Renamed';
    await doc!.save();
    assert.equal((await raw(insertedId)).phone, '01700000001', 'untouched plain text waits for the migration');
  });

  it('encrypts orders, and keeps the account-closure marker readable', async () => {
    const id = await insertRawOrder({ ...ADDRESS });
    await Order.updateOne({ _id: id }, { $set: { 'shippingAddress.phone': '01755555555' } });
    const stored = await rawOrder(id);
    assert.ok(isToken(stored.shippingAddress.phone));
    assert.equal(stored.shippingAddress.street, ADDRESS.street, 'not changed by the update: waits for the migration');
    const lean = (await Order.findById(id).lean()) as Record<string, any>;
    assert.equal(lean.shippingAddress.phone, '01755555555');
    await Order.collection.updateMany({ _id: id }, { $set: { 'shippingAddress.phone': 'Removed' } });
    assert.equal(((await Order.findById(id).lean()) as Record<string, any>).shippingAddress.phone, 'Removed');
  });

  it('refuses insertMany, which would validate encrypted text', async () => {
    await assert.rejects(User.insertMany([{ name: 'X Y', email: 'x@example.com', password: PASSWORD }]), EncryptedInsertError);
  });

  it('fails loudly, without the encrypted value, when the key cannot read the data', async () => {
    const { _id } = await createUser();
    await withKeys(newKey(), undefined, async () => {
      await assert.rejects(User.findById(_id), (err: Error & { code?: string }) => err.code === 'UNKNOWN_KEY' && !err.message.includes('enc:v1:'));
      await assert.rejects(User.findById(_id).lean(), (err: { code?: string }) => err.code === 'UNKNOWN_KEY');
      await assert.rejects(checkStoredEncryption(), (err: { code?: string }) => err.code === 'UNKNOWN_KEY');
    });
    assert.ok((await checkStoredEncryption()).verified > 0);
  });
});

// ---------- The migration ----------

/** Accounts and orders as they were before encryption, written straight into the collections. */
const seedPlain = async () => {
  const users = await User.collection.insertMany([
    { name: 'Plain One', email: 'p1@example.com', phone: '01710000001', dateOfBirth: '1990-01-01', addresses: [{ ...ADDRESS, _id: new mongoose.Types.ObjectId() }, { ...ADDRESS, phone: '01710000011', street: 'Second', _id: new mongoose.Types.ObjectId() }] },
    { name: 'Plain Two', email: 'p2@example.com', phone: '+880 1710-000002', dateOfBirth: '', addresses: [] },
    { name: 'Numeric Phone', email: 'p3@example.com', phone: 1710000003, addresses: [] },
    { name: 'Nothing Personal', email: 'p4@example.com', phone: '', dateOfBirth: '', addresses: [] },
    { name: 'No Fields', email: 'p5@example.com' },
  ] as never[]);
  const orders = [await insertRawOrder({ ...ADDRESS }), await insertRawOrder({ ...ADDRESS, phone: 'Removed' })];
  return { userIds: Object.values(users.insertedIds), orders };
};

const snapshot = async () =>
  JSON.stringify({
    users: await User.collection.find({}).sort({ _id: 1 }).toArray(),
    orders: await Order.collection.find({}).sort({ _id: 1 }).toArray(),
  });

const migrate = (options: Partial<Parameters<typeof runEncryptionMigration>[0]> = {}) => runEncryptionMigration({ dryRun: false, ...options });

describe('migration of existing data', () => {
  it('dry run: counts what would be encrypted and changes nothing', async () => {
    await seedPlain();
    const before_ = await snapshot();
    const report = await migrate({ dryRun: true });
    assert.equal(await snapshot(), before_, 'the data is byte for byte the same');
    assert.equal(await EncryptionMigrationRun.countDocuments(), 0, 'not even a run record');
    const users = report.collections.find((c) => c.collection === 'users')!;
    assert.equal(report.mode, 'dry-run');
    assert.equal(users.inspected, 5);
    assert.equal(users.requiringEncryption, 3);
    assert.equal(users.skipped, 2);
    assert.equal(users.encrypted, 0);
    assert.deepEqual(users.fields, { phone: 3, dateOfBirth: 1, 'addresses.phone': 2, 'addresses.street': 2 });
    assert.equal(users.fieldsEncrypted, 8);
    const orders = report.collections.find((c) => c.collection === 'orders')!;
    assert.deepEqual(orders.fields, { 'shippingAddress.phone': 1, 'shippingAddress.street': 2 });
    noTokens(report);
    assert.doesNotMatch(JSON.stringify(report), /01710000001|House 12/, 'the report holds no values');
  });

  it('encrypts every plain value, keeps meaning and unrelated fields, and verifies the writes', async () => {
    const { userIds, orders } = await seedPlain();
    const report = await migrate({ batchSize: 2 });
    assert.equal(report.status, 'completed');
    assert.equal(report.totals.failed, 0);
    assert.equal(report.totals.fieldsEncrypted, 11);

    const one = await raw(userIds[0]);
    assert.equal(enc.decryptValue(one.phone), '01710000001');
    assert.equal(enc.decryptValue(one.addresses[1].phone), '01710000011');
    assert.equal(enc.decryptValue(one.addresses[1].street), 'Second');
    assert.equal(one.addresses[0].city, 'Dhaka');
    assert.equal(one.email, 'p1@example.com');
    assert.equal(one.phoneLookup, enc.lookupHash('1710000001'));
    assert.equal(enc.decryptValue((await raw(userIds[1])).phone), '+880 1710-000002');
    assert.equal(enc.decryptValue((await raw(userIds[2])).phone), '1710000003', 'a numeric phone keeps its digits');
    assert.equal((await raw(userIds[3])).phone, '');
    assert.equal((await rawOrder(orders[1])).shippingAddress.phone, 'Removed');
    assert.ok(isToken((await rawOrder(orders[0])).shippingAddress.street));

    // The application reads it all as before.
    assert.equal((await User.findById(userIds[0]))!.addresses[1].street, 'Second');
    const run = await EncryptionMigrationRun.findById(report.runId).lean();
    assert.equal(run!.status, 'completed');
    assert.equal(run!.keyId, enc.currentKeyId());
    noTokens(run);
  });

  it('is idempotent: a second run encrypts nothing and changes nothing', async () => {
    await seedPlain();
    await migrate();
    const once = await snapshot();
    const report = await migrate();
    assert.equal(await snapshot(), once, 'no value was encrypted twice or rewritten');
    assert.equal(report.totals.fieldsEncrypted, 0);
    assert.equal(report.totals.encrypted, 0);
    assert.equal(report.totals.requiringEncryption, 0);
    assert.equal(report.collections.find((c) => c.collection === 'users')!.alreadyEncrypted, 3);
  });

  it('leaves damaged values alone, reports them, and still migrates the rest', async () => {
    const { userIds } = await seedPlain();
    const broken = enc.encryptValue('01799999999').slice(0, -3) + 'AAA';
    const { insertedId } = await User.collection.insertOne({ name: 'Damaged', email: 'd@example.com', phone: broken, dateOfBirth: '1999-09-09' } as never);
    const report = await migrate();
    const users = report.collections.find((c) => c.collection === 'users')!;
    assert.equal(report.status, 'completed_with_errors');
    assert.equal(users.failed, 1);
    assert.deepEqual(users.errors, [{ id: String(insertedId), path: 'phone', code: 'TAMPERED' }]);
    const damaged = await raw(insertedId);
    assert.equal(damaged.phone, broken, 'never overwritten');
    assert.equal(damaged.dateOfBirth, '1999-09-09', 'the whole document is left for recovery');
    assert.ok(isToken((await raw(userIds[0])).phone), 'the others were migrated');
  });

  it('can be stopped between batches and resumed', async () => {
    const { userIds } = await seedPlain();
    let batches = 0;
    const first = await migrate({ batchSize: 2, collections: ['users'], shouldStop: () => batches++ >= 1 });
    assert.equal(first.status, 'interrupted');
    assert.ok(isToken((await raw(userIds[0])).phone));
    assert.equal((await raw(userIds[2])).phone, 1710000003, 'not reached yet');
    const second = await migrate({ collections: ['users'] });
    assert.equal(second.status, 'completed');
    assert.ok(isToken((await raw(userIds[2])).phone));
  });

  it('re-encrypts values under an older key with --rotate', async () => {
    const oldKey = newKey();
    const { userIds } = await withKeys(oldKey, undefined, async () => {
      const seeded = await seedPlain();
      await migrate();
      return seeded;
    });
    const freshKey = newKey();
    await withKeys(freshKey, oldKey, async () => {
      const plainRun = await migrate();
      assert.equal(plainRun.totals.fieldsRotated, 0, 'without --rotate older values stay as they are');
      assert.ok(plainRun.totals.lookupsUpdated > 0, 'lookup hashes follow the current key');
      const rotated = await migrate({ rotate: true });
      assert.equal(rotated.totals.fieldsRotated, 11);
      const stored = await raw(userIds[0]);
      assert.equal(enc.keyIdOf(stored.phone), enc.currentKeyId());
      assert.equal(enc.decryptValue(stored.phone), '01710000001');
    });
    await withKeys(freshKey, undefined, async () => assert.equal((await User.findById(userIds[0]))!.phone, '01710000001', 'the old key is no longer needed'));
  });

  it('runs one at a time, and takes over from a run whose process died', async () => {
    const now = new Date();
    await EncryptionMigrationRun.create({ status: 'running', mode: 'encrypt', keyId: 'abcd1234', batchSize: 200, startedAt: now, heartbeatAt: now });
    await assert.rejects(migrate(), MigrationLockedError);
    await EncryptionMigrationRun.updateMany({}, { $set: { heartbeatAt: new Date(Date.now() - STALE_RUN_MS - 1000) } });
    assert.equal((await migrate()).status, 'completed');
    assert.equal(await EncryptionMigrationRun.countDocuments({ status: 'interrupted' }), 1);
  });

  it('refuses to start without a valid key', async () => {
    await withKeys(undefined, undefined, () => assert.rejects(migrate({ dryRun: true }), (err: { code?: string }) => err.code === 'NOT_CONFIGURED'));
  });
});

// ---------- The API ----------

describe('API: unchanged for the application', () => {
  const login = async (email: string) => {
    const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data.accessToken as string;
  };

  it('signs in, updates and returns the profile and addresses in plain text, storing them encrypted', async () => {
    const user = await createUser({ email: 'api@example.com', isEmailVerified: true });
    const token = await login('api@example.com');
    const auth = (r: request.Test) => r.set('Authorization', `Bearer ${token}`);

    const put = await auth(request(app).put('/api/v1/users/profile')).send({ name: 'Rahim Ahmed', email: 'api@example.com', phone: '01812345678', dateOfBirth: '1994-04-04' });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    noTokens(put.body);
    const got = await auth(request(app).get('/api/v1/users/profile'));
    assert.equal(got.body.user.phone, '01812345678');
    assert.equal(got.body.user.dateOfBirth, '1994-04-04');
    assert.equal('phoneLookup' in got.body.user, false);
    noTokens(got.body);

    const added = await auth(request(app).post('/api/v1/users/addresses')).send({ ...ADDRESS, street: 'Road 7, Banani' });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    noTokens(added.body);
    const list = await auth(request(app).get('/api/v1/users/addresses'));
    assert.ok(list.body.addresses.some((a: { street: string }) => a.street === 'Road 7, Banani'));
    noTokens(list.body);

    const stored = await raw(user._id);
    assert.equal(enc.decryptValue(stored.phone), '01812345678');
    assert.ok(stored.addresses.every((a: { street: string }) => isToken(a.street)));
  });
});
