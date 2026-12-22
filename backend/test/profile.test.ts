// Profile setup tests: how the completion percentage is worked out, every step that changes it,
// confirming a changed email address, and who may call the API.
//
//   npm test
//
// In-memory MongoDB and a stub mailer (emails are recorded, not sent).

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
  OTP_RESEND_RATE_LIMIT: '100000',
  OTP_VERIFY_RATE_LIMIT: '100000',
});
for (const name of ['CLIENT_URL', 'OTP_MAX_ATTEMPTS', 'OTP_EXPIRY_MINUTES', 'OTP_RESEND_COOLDOWN_SECONDS', 'OTP_MAX_SENDS_PER_HOUR']) delete process.env[name];

interface Mail {
  to: string;
  text: string;
}
const outbox: Mail[] = [];
let mailFails = false;
mock.module(new URL('../src/config/mailer.ts', import.meta.url).href, {
  namedExports: {
    sendMail: async (mail: Mail) => {
      if (mailFails) throw new Error('SMTP down');
      outbox.push(mail);
    },
    isMailConfigured: () => true,
    verifyMailer: async () => true,
  },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: ProfilePhoto } = await import('../src/models/ProfilePhoto.ts');
const { default: EmailVerification } = await import('../src/models/EmailVerification.ts');
const { PROFILE_FIELDS, profileCompletion } = await import('../src/services/profileCompletion.ts');

// ---------- Helpers ----------

const PASSWORD = 'Secret123';
const tokens = { a: '', b: '' };
type Who = keyof typeof tokens;

const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', url: string, who: Who | null = 'a') => {
  const req = request(app)[method](`/api/v1/users${url}`);
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};
const login = async (who: Who) => {
  const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  tokens[who] = res.body.data.accessToken;
};
const completion = async (who: Who = 'a') => {
  const res = await call('get', '/profile/completion', who);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};
const percent = async (who: Who = 'a') => (await completion(who)).completionPercentage as number;
const save = (body: Record<string, unknown>, who: Who = 'a') =>
  call('put', '/profile', who).send({ name: 'Rahim Ahmed', email: `${who}@example.com`, phone: '', ...body });

const ADDRESS = {
  fullName: 'Rahim Ahmed',
  phone: '01712345678',
  street: 'House 12, Road 5',
  city: 'Dhaka',
  state: 'Dhaka',
  postalCode: '1207',
  country: 'Bangladesh',
};
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), crypto.randomBytes(64)]);
const upload = (body: Buffer, type = 'image/png', method: 'put' | 'patch' = 'put') =>
  call(method, method === 'put' ? '/profile/photo' : '/profile/avatar').set('Content-Type', type).send(body);

const isoYearsAgo = (years: number, days = 0) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const lastCode = (to: string) => {
  const code = /verification code is: (\d{6})/.exec(outbox.filter((m) => m.to === to).at(-1)?.text ?? '')?.[1];
  assert.ok(code, `a code was sent to ${to}`);
  return code;
};
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
const sendCode = (who: Who = 'a') => call('post', '/profile/email/send-code', who);
const verify = (code: unknown, who: Who = 'a') => call('post', '/profile/email/verify', who).send({ code });
const skipCooldown = () => EmailVerification.updateMany({}, { $set: { lastSentAt: new Date(Date.now() - 61_000) } });

// ---------- Setup ----------

let mongod: MongoMemoryServer;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User.init(), ProfilePhoto.init(), EmailVerification.init()]);
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  outbox.length = 0;
  mailFails = false;
  await Promise.all([User, ProfilePhoto, EmailVerification].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
  for (const who of ['a', 'b'] as const) {
    await User.create({ name: 'Rahim Ahmed', email: `${who}@example.com`, password: PASSWORD, isEmailVerified: true });
    await login(who);
  }
});

// ---------- Tests ----------

describe('completion policy', () => {
  it('has weights that add up to 100', () => {
    assert.equal(PROFILE_FIELDS.reduce((n, f) => n + f.weight, 0), 100);
  });

  it('never rounds up to 100 while something is missing', () => {
    const policy = [
      { ...PROFILE_FIELDS[0], weight: 999 },
      { ...PROFILE_FIELDS.find((f) => f.key === 'phoneNumber')!, weight: 1 },
    ];
    const result = profileCompletion({ name: 'Rahim Ahmed', email: 'a@example.com' }, policy);
    assert.equal(result.completionPercentage, 99);
    assert.equal(result.isComplete, false);
  });

  it('checks saved values with the form’s own rules', () => {
    const result = profileCompletion({
      name: 'R',
      email: 'not-an-email',
      isEmailVerified: true,
      phone: '12345',
      dateOfBirth: '2001-02-30',
      addresses: [{ isDefault: true, ...ADDRESS, postalCode: '' }],
    });
    assert.deepEqual(result.completedFields, []);
    assert.equal(result.completionPercentage, 0);
  });

  it('works for accounts saved before these fields existed', async () => {
    await User.collection.updateOne({ email: 'a@example.com' }, { $unset: { dateOfBirth: 1, addresses: 1, phone: 1, avatar: 1, isEmailVerified: 1 } });
    const body = await completion();
    assert.equal(body.completionPercentage, 15);
    assert.deepEqual(body.completedFields, ['fullName']);
  });
});

describe('completion over the API', () => {
  it('starts with the name and verified email of a new account', async () => {
    const body = await completion();
    assert.equal(body.completionPercentage, 35);
    assert.deepEqual(body.completedFields, ['fullName', 'email']);
    assert.deepEqual(body.incompleteFields, ['phoneNumber', 'shippingAddress', 'profilePicture', 'notificationPreferences']);
    assert.equal(body.isComplete, false);
  });

  it('rises with every step to 100 and falls again when something is removed', async () => {
    assert.equal((await upload(PNG)).status, 200);
    assert.equal(await percent(), 45);
    assert.equal((await save({ phone: '01712345678' })).status, 200);
    assert.equal(await percent(), 60);
    // Can be saved, but doesn't count.
    assert.equal((await save({ phone: '01712345678', dateOfBirth: '1998-04-21' })).status, 200);
    assert.equal(await percent(), 60);
    assert.equal((await completion()).fields.find((f: { key: string }) => f.key === 'shippingAddress').gain, 40);
    const added = await call('post', '/addresses').send(ADDRESS);
    assert.equal(added.status, 201);

    const full = await completion();
    assert.equal(full.completionPercentage, 100);
    assert.equal(full.isComplete, true);
    // Optional: 100 without it.
    assert.deepEqual(full.incompleteFields, ['notificationPreferences']);

    // Still there after signing in again.
    await login('a');
    assert.equal(await percent(), 100);
    assert.equal((await call('get', '/profile')).body.user.dateOfBirth, '1998-04-21');

    await call('delete', `/addresses/${added.body.address.id}`);
    assert.equal(await percent(), 60);
    await save({ phone: '', dateOfBirth: '' });
    assert.equal(await percent(), 45);
    await call('delete', '/profile/photo');
    assert.equal(await percent(), 35);
  });

  it('is each user’s own', async () => {
    await save({ phone: '01712345678' });
    assert.equal(await percent('a'), 50);
    assert.equal(await percent('b'), 35);
    // An id in the request changes nothing.
    const other = (await User.findOne({ email: 'b@example.com' }))!.id;
    await save({ name: 'Changed Name', id: other, userId: other, _id: other });
    assert.equal((await User.findById(other))!.name, 'Rahim Ahmed');
  });

  it('needs a signed-in user', async () => {
    for (const [method, url] of [
      ['get', '/profile'],
      ['put', '/profile'],
      ['get', '/profile/completion'],
      ['patch', '/profile/avatar'],
      ['post', '/profile/email/send-code'],
      ['post', '/profile/email/verify'],
    ] as const) {
      assert.equal((await call(method, url, null)).status, 401, `${method} ${url}`);
    }
  });
});

describe('saving the profile', () => {
  it('keeps the date of birth when a client doesn’t send it', async () => {
    await save({ dateOfBirth: '1998-04-21' });
    await save({ phone: '01712345678' });
    assert.equal((await User.findOne({ email: 'a@example.com' }))!.dateOfBirth, '1998-04-21');
  });

  it('refuses dates that don’t exist, are in the future, or are too recent or too old', async () => {
    for (const dateOfBirth of ['2001-02-30', '21/04/1998', 'yesterday', '1850-01-01', isoYearsAgo(0, 2), isoYearsAgo(5), isoYearsAgo(13, 2), 19980421, { $gt: '' }]) {
      const res = await save({ dateOfBirth });
      assert.equal(res.status, 400, String(dateOfBirth));
      assert.ok(res.body.errors.dateOfBirth);
    }
    assert.equal((await save({ dateOfBirth: isoYearsAgo(13) })).status, 200);
  });

  it('refuses an invalid name or phone and leaves the percentage alone', async () => {
    for (const bad of [{ name: '' }, { name: '<b>x</b>' }, { phone: '12345' }, { phone: '01212345678' }]) {
      assert.equal((await save(bad)).status, 400);
    }
    assert.equal(await percent(), 35);
  });

  it('refuses an incomplete address', async () => {
    assert.equal((await call('post', '/addresses').send({ ...ADDRESS, postalCode: '' })).status, 400);
    assert.equal(await percent(), 35);
  });
});

describe('profile picture', () => {
  it('can also be sent as PATCH /profile/avatar, and replaced', async () => {
    const first = await upload(PNG, 'image/png', 'patch');
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.match(first.body.user.avatar, /^\/api\/users\/[0-9a-f]{24}\/photo\?v=\d+$/);
    assert.equal((await upload(PNG)).status, 200);
    assert.equal(await ProfilePhoto.countDocuments(), 1);
  });

  it('refuses other files, disguised files and files that are too large', async () => {
    assert.equal((await upload(Buffer.from('GIF89a'), 'image/gif')).status, 400);
    assert.equal((await upload(Buffer.from('<svg onload=alert(1)>'), 'image/png')).status, 400);
    assert.equal((await upload(Buffer.alloc(0), 'image/png')).status, 400);
    assert.equal((await upload(Buffer.concat([PNG, Buffer.alloc(310 * 1024)]))).status, 413);
    assert.equal(await percent(), 35);
  });
});

describe('confirming a changed email address', () => {
  const change = () => save({ email: 'new@example.com' });

  it('stops counting the email until the new address is confirmed', async () => {
    await change();
    const body = await completion();
    assert.equal(body.completionPercentage, 15);
    assert.ok(body.incompleteFields.includes('email'));

    const sent = await sendCode();
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal(sent.body.verification.email, 'new@example.com');
    const code = lastCode('new@example.com');
    assert.ok(!JSON.stringify(sent.body).includes(code));

    const res = await verify(code);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.user.emailVerified, true);
    assert.equal(await percent(), 35);
    assert.equal((await verify(code)).body.code, 'EMAIL_ALREADY_VERIFIED');
    assert.equal((await sendCode()).status, 409);
  });

  it('locks the code after five wrong tries', async () => {
    await change();
    await sendCode();
    const code = lastCode('new@example.com');
    for (let left = 4; left > 0; left--) {
      const res = await verify(wrong(code));
      assert.equal(res.body.code, 'OTP_INVALID');
      assert.equal(res.body.attemptsLeft, left);
    }
    assert.equal((await verify(wrong(code))).body.code, 'OTP_LOCKED');
    assert.equal((await verify(code)).body.code, 'OTP_LOCKED');
    assert.equal(await percent(), 15);
  });

  it('refuses expired codes, bad input and someone else’s code', async () => {
    await change();
    await save({ email: 'other@example.com' }, 'b');
    await sendCode('a');
    const code = lastCode('new@example.com');
    assert.equal((await verify(code, 'b')).body.code, 'OTP_EXPIRED');
    for (const bad of ['', '12345', 'abcdef', 123456, { $ne: null }]) assert.equal((await verify(bad)).status, 400);
    await EmailVerification.updateMany({}, { $set: { otpExpiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await verify(code)).body.code, 'OTP_EXPIRED');
  });

  it('does not let a code for one address confirm another', async () => {
    await change();
    await sendCode();
    const code = lastCode('new@example.com');
    await save({ email: 'victim@example.com' });
    assert.equal((await verify(code)).body.code, 'OTP_EXPIRED');
    assert.equal((await User.findOne({ email: 'victim@example.com' }))!.isEmailVerified, false);
  });

  it('limits how often codes are sent, also across address changes', async () => {
    await change();
    assert.equal((await sendCode()).status, 200);
    assert.equal((await sendCode()).body.code, 'OTP_COOLDOWN');
    for (let i = 2; i <= 5; i++) {
      await save({ email: `new${i}@example.com` });
      await skipCooldown();
      assert.equal((await sendCode()).status, 200);
    }
    await skipCooldown();
    const res = await sendCode();
    assert.equal(res.status, 429);
    assert.equal(res.body.code, 'OTP_LIMIT');
    // Each change also tells the old address; only the codes are limited.
    assert.equal(outbox.filter((m) => /verification code is/.test(m.text)).length, 5);
  });

  it('says so when the email can’t be sent, and allows another try at once', async () => {
    await change();
    mailFails = true;
    assert.equal((await sendCode()).body.code, 'EMAIL_SEND_FAILED');
    mailFails = false;
    assert.equal((await sendCode()).status, 200);
  });
});
