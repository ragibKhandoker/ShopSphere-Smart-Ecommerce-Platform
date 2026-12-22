// Admin Messages (docs/ADMIN_MESSAGES.md): drafts, audiences, sending in the background, settings, email delivery
// records, retrying only what failed, scheduling, and the recipient's own copy.
//
//   npm test
//
// In-memory MongoDB, and a small fake SMTP server on this machine: no email leaves it.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

// ---------- Fake SMTP server ----------

/** Addresses the mail server refuses for good (550). */
const refusedTo = new Set<string>();
const inbox: { to: string; raw: string }[] = [];

const smtp = net.createServer((socket) => {
  socket.on('error', () => {});
  let buffer = '';
  let inData = false;
  let to = '';
  socket.write('220 fake\r\n');
  socket.on('data', (chunk) => {
    buffer += chunk.toString('latin1');
    for (;;) {
      const end = buffer.indexOf(inData ? '\r\n.\r\n' : '\r\n');
      if (end < 0) return;
      const part = buffer.slice(0, end);
      buffer = buffer.slice(end + (inData ? 5 : 2));
      if (inData) {
        inData = false;
        inbox.push({ to, raw: part.replace(/=\r\n/g, '').replace(/=3D/g, '=') });
        socket.write('250 queued\r\n');
      } else if (/^EHLO/i.test(part)) socket.write('250-fake\r\n250 AUTH PLAIN\r\n');
      else if (/^RCPT/i.test(part)) {
        to = /<(.*)>/.exec(part)?.[1] ?? '';
        socket.write(refusedTo.has(to) ? '550 5.1.1 no such mailbox\r\n' : '250 ok\r\n');
      } else if (/^DATA/i.test(part)) {
        inData = true;
        socket.write('354 go\r\n');
      } else socket.write('250 ok\r\n');
    }
  });
});
await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));

// ---------- Setup ----------

const MANY = '100000';
Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  CLIENT_URL: 'https://shop.example.com',
  EMAIL_HOST: '127.0.0.1',
  EMAIL_PORT: String((smtp.address() as net.AddressInfo).port),
  EMAIL_USER: 'shop@example.com',
  EMAIL_PASS: 'smtp-secret',
  EMAIL_FROM: 'ShopSphere <shop@example.com>',
  EMAIL_REQUIRE_TLS: 'false',
  LOGIN_RATE_LIMIT: MANY,
  LOGIN_GUESS_DAILY_LIMIT: MANY,
  MESSAGE_SEND_RATE_LIMIT: MANY,
  MESSAGE_WRITE_RATE_LIMIT: MANY,
  MESSAGE_PREVIEW_RATE_LIMIT: MANY,
  NOTIFICATION_PREFERENCES_RATE_LIMIT: MANY,
  NOTIFICATION_WRITE_RATE_LIMIT: MANY,
  // Two accounts a batch: every send goes through several batches.
  MESSAGE_BATCH_SIZE: '2',
});
for (const name of ['EMAIL_SECURE', 'JWT_SECRET', 'RATE_LIMIT_STORE', 'EMAIL_WORKER']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: NotificationPreference } = await import('../src/models/NotificationPreference.ts');
const { default: AdminMessage } = await import('../src/models/AdminMessage.ts');
const { default: MessageDelivery } = await import('../src/models/MessageDelivery.ts');
const { default: AuditLog } = await import('../src/models/AuditLog.ts');
const { default: Order } = await import('../src/models/Order.ts');
const { processEmailQueue } = await import('../src/services/emailService.ts');
const { processDueMessages } = await import('../src/services/adminMessages.ts');

const PASSWORD = 'Secret123';
type Who = 'rahim' | 'karim' | 'nadia' | 'gazi' | 'pia' | 'bob' | 'admin';
/** Those that sign in in the tests (bob is blocked). */
const SIGNS_IN = ['rahim', 'karim', 'nadia', 'gazi', 'admin'] as const;
const tokens = {} as Record<Who, string>;
const ids = {} as Record<Who, mongoose.Types.ObjectId>;
const seller = (shopName: string, slug: string, status: string) => ({ shopName, slug, businessType: 'individual', status, appliedAt: new Date() });
const people: Record<Who, Record<string, unknown>> = {
  rahim: { name: 'Rahim Ahmed' },
  karim: { name: 'Karim Uddin' },
  // Never confirmed her email address.
  nadia: { name: 'Nadia Islam', isEmailVerified: false },
  gazi: { name: 'Gazi Owner', phone: '01711111111', role: 'seller', seller: seller('Gadget House', 'gadget-house', 'approved') },
  pia: { name: 'Pia Pending', phone: '01722222222', role: 'seller', seller: seller('Pia Shop', 'pia-shop', 'pending') },
  bob: { name: 'Bob Blocked', isActive: false },
  admin: { name: 'Admin User', role: 'admin' },
};

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const call = (method: Method, url: string, who?: Who, body?: object) => {
  const req = request(app)[method](`/api/v1${url}`);
  if (who) req.set('Authorization', `Bearer ${tokens[who]}`);
  return body ? req.send(body) : req;
};
const ok = async (method: Method, url: string, who: Who, body?: object) => {
  const res = await call(method, url, who, body);
  assert.ok(res.status < 300, `${method} ${url}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};

const MESSAGE = {
  title: 'Weekend update',
  content: 'Hello **everyone**.\n- New arrivals\n- Faster delivery',
  category: 'general',
  channels: { inApp: true, email: false },
  audience: { type: 'all' },
};
const BOTH = { inApp: true, email: true };

/** Waits for the emails a send queued, and sends them. */
const settle = async () => {
  await new Promise((r) => setTimeout(r, 30));
  await processEmailQueue();
};
const draft = async (change: object = {}) => (await ok('post', '/admin/messages', 'admin', { ...MESSAGE, ...change })).message;
const details = async (id: string) => (await ok('get', `/admin/messages/${id}`, 'admin')).message;
const deliveries = async (id: string, query = '') => (await ok('get', `/admin/messages/${id}/deliveries?limit=100${query}`, 'admin')).deliveries as Row[];
/** Sends it now and waits until sending (and the emails) are done. */
const sendNow = async (id: string) => {
  await ok('post', `/admin/messages/${id}/send`, 'admin', { confirm: true });
  await processDueMessages();
  await settle();
  return details(id);
};
const broadcast = async (change: object = {}) => sendNow((await draft(change)).id);
const notified = async (who: Who) => Notification.countDocuments({ user: ids[who] });
const mailsTo = (who: Who) => inbox.filter((m) => m.to === `${who}@example.com`);
const want = (who: Who, promotionalOffers: object) => NotificationPreference.create({ userId: ids[who], preferences: { promotionalOffers } });
const recipients = (rows: Row[], channel: string, status: string) =>
  rows
    .filter((r) => r.channel === channel && r.status === status)
    .map((r) => r.recipient)
    .sort();

interface Row {
  recipient: string;
  email: string;
  channel: string;
  status: string;
  reason: string | null;
  attempts: number;
}

let mongo: MongoMemoryServer;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([User, EmailJob, Notification, NotificationPreference, AdminMessage, MessageDelivery, AuditLog].map((m) => (m as mongoose.Model<unknown>).init()));
  for (const who of Object.keys(people) as Who[]) {
    const user = await User.create({ email: `${who}@example.com`, password: PASSWORD, isEmailVerified: true, ...people[who] });
    ids[who] = user._id;
  }
  for (const who of SIGNS_IN) {
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
  await settle();
});
after(async () => {
  await settle();
  await mongoose.disconnect();
  await mongo.stop();
  smtp.close();
});
beforeEach(async () => {
  await settle();
  refusedTo.clear();
  await Promise.all([EmailJob, Notification, NotificationPreference, AdminMessage, MessageDelivery].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
  await Order.collection.deleteMany({});
  inbox.length = 0;
});

// ---------- Drafts ----------

describe('drafts', () => {
  it('an admin saves a draft: nothing is sent, and it can still be changed', async () => {
    const saved = await draft({ cta: { label: 'See what is new', link: '/shop' } });
    assert.deepEqual([saved.status, saved.audienceLabel, saved.subject, saved.cta.link], ['draft', 'All customers and sellers', 'Weekend update', '/shop']);
    assert.deepEqual([await MessageDelivery.countDocuments(), await Notification.countDocuments()], [0, 0]);

    const edited = await ok('patch', `/admin/messages/${saved.id}`, 'admin', { ...MESSAGE, title: 'Weekend news', subject: 'News for your weekend', cta: null });
    assert.deepEqual([edited.message.title, edited.message.subject, edited.message.cta, edited.message.status], ['Weekend news', 'News for your weekend', null, 'draft']);
    await ok('delete', `/admin/messages/${saved.id}`, 'admin');
    assert.equal((await call('get', `/admin/messages/${saved.id}`, 'admin')).status, 404);
  });

  it('only admins may use any of it', async () => {
    const saved = await draft();
    const id = saved.id;
    const routes: [Method, string, object?][] = [
      ['get', '/admin/messages'],
      ['post', '/admin/messages', MESSAGE],
      ['get', `/admin/messages/${id}`],
      ['patch', `/admin/messages/${id}`, MESSAGE],
      ['delete', `/admin/messages/${id}`],
      ['post', '/admin/messages/preview-recipients', { audience: { type: 'all' }, channels: BOTH, category: 'general' }],
      ['get', '/admin/messages/recipients?q=rahim'],
      ['post', `/admin/messages/${id}/send`, { confirm: true }],
      ['post', `/admin/messages/${id}/schedule`, { confirm: true, scheduledAt: new Date(Date.now() + 3_600_000).toISOString() }],
      ['post', `/admin/messages/${id}/cancel`],
      ['post', `/admin/messages/${id}/retry-failed`],
      ['get', `/admin/messages/${id}/deliveries`],
    ];
    for (const [method, url, body] of routes) {
      assert.equal((await call(method, url, undefined, body)).status, 401, `${method} ${url}`);
      for (const who of ['rahim', 'gazi'] as const) assert.equal((await call(method, url, who, body)).status, 403, `${who} ${method} ${url}`);
    }
    assert.equal((await details(id)).status, 'draft');
    assert.equal(await Notification.countDocuments(), 0);
  });

  it('refuses what isn’t a proper message, and keeps HTML from ever being stored', async () => {
    const bad: object[] = [
      { title: '' },
      { title: '<img src=x onerror=alert(1)>' },
      { content: 'Too short' },
      { category: 'promotions' },
      { channels: { inApp: false, email: false } },
      { audience: { type: 'roles', roles: [] } },
      { audience: { type: 'segment' } },
      { audience: { type: 'users', userIds: [] } },
      { audience: { type: 'users', userIds: ['not-an-id'] } },
      { audience: { type: 'users', userIds: Array.from({ length: 501 }, () => new mongoose.Types.ObjectId().toString()) } },
      { cta: { label: 'Go', link: 'javascript:alert(1)' } },
      { cta: { label: 'Go', link: 'http://plain.example' } },
      { cta: { label: 'Go', link: '//evil.example' } },
      { extra: true },
    ];
    for (const change of bad) {
      const res = await call('post', '/admin/messages', 'admin', { ...MESSAGE, ...change });
      assert.deepEqual([res.status, res.body.success], [400, false], JSON.stringify(change).slice(0, 120));
    }
    const saved = await draft({ content: 'Hello <script>alert(1)</script><b>friends</b>, see [this](javascript:alert(1)) offer.' });
    assert.equal(saved.content, 'Hello friends, see [this](javascript:alert(1)) offer.');
    assert.equal(await AdminMessage.countDocuments(), 1);
  });
});

// ---------- Who gets it ----------

describe('audiences', () => {
  it('the preview counts as sending will: settings, confirmed addresses, blocked accounts', async () => {
    await want('rahim', { inApp: true, email: true });
    const preview = async (body: object) => (await ok('post', '/admin/messages/preview-recipients', 'admin', { channels: BOTH, ...body })).preview;
    // Everyone but bob (blocked) and the admin: rahim, karim, nadia, gazi, pia.
    const general = await preview({ audience: { type: 'all' }, category: 'general' });
    assert.deepEqual(general, { eligible: 5, inApp: { reach: 5, optedOut: 0 }, email: { reach: 4, optedOut: 0, noVerifiedEmail: 1 }, excluded: 0, preference: 'Account updates' });
    // Offers only reach those who asked for them.
    const offer = await preview({ audience: { type: 'roles', roles: ['customer'] }, category: 'promotional' });
    assert.deepEqual([offer.eligible, offer.inApp, offer.email.reach, offer.preference], [3, { reach: 1, optedOut: 2 }, 1, 'Promotional offers']);
    const picked = await preview({ audience: { type: 'users', userIds: [ids.rahim, ids.bob, new mongoose.Types.ObjectId()].map(String) }, category: 'general' });
    assert.deepEqual([picked.eligible, picked.excluded], [1, 2]);
  });

  it('"all" is every customer and seller; admins and blocked accounts get nothing', async () => {
    const sent = await broadcast();
    assert.deepEqual([sent.status, sent.stats.recipients, sent.stats.inApp.sent], ['sent', 5, 5]);
    for (const who of ['rahim', 'karim', 'nadia', 'gazi', 'pia'] as const) assert.equal(await notified(who), 1, who);
    for (const who of ['admin', 'bob'] as const) assert.equal(await notified(who), 0, who);
    const [n] = (await ok('get', '/notifications', 'rahim')).notifications;
    assert.deepEqual([n.type, n.title, n.link], ['system_update', 'Weekend update', `/messages/${sent.id}`]);
  });

  it('a role, a segment, or accounts picked one by one', async () => {
    const sellers = await broadcast({ audience: { type: 'roles', roles: ['seller', 'admin'] } });
    assert.deepEqual(recipients(await deliveries(sellers.id), 'inApp', 'sent'), ['Admin User', 'Gazi Owner', 'Pia Pending']);

    const approved = await broadcast({ audience: { type: 'segment', segment: 'sellers_approved' } });
    assert.deepEqual(recipients(await deliveries(approved.id), 'inApp', 'sent'), ['Gazi Owner']);

    await Order.collection.insertOne({ user: ids.karim, status: 'placed', createdAt: new Date() });
    const buyers = await broadcast({ audience: { type: 'segment', segment: 'customers_recent_buyers' } });
    assert.deepEqual(recipients(await deliveries(buyers.id), 'inApp', 'sent'), ['Karim Uddin']);
    const others = await broadcast({ audience: { type: 'segment', segment: 'customers_without_orders' } });
    assert.deepEqual(recipients(await deliveries(others.id), 'inApp', 'sent'), ['Nadia Islam', 'Rahim Ahmed']);

    const picked = await broadcast({ audience: { type: 'users', userIds: [String(ids.rahim), String(ids.bob)] } });
    assert.deepEqual([picked.audienceLabel, picked.selectedUsers.map((u: { name: string }) => u.name)], ['2 selected accounts', ['Rahim Ahmed', 'Bob Blocked']]);
    assert.deepEqual(recipients(await deliveries(picked.id), 'inApp', 'sent'), ['Rahim Ahmed']);
  });

  it('the account picker finds accounts by name or email, never closed ones', async () => {
    const find = async (q: string) => (await ok('get', `/admin/messages/recipients?q=${encodeURIComponent(q)}`, 'admin')).users.map((u: { name: string }) => u.name);
    assert.deepEqual(await find('rahim'), ['Rahim Ahmed']);
    assert.deepEqual(await find('@example.com'), ['Admin User', 'Gazi Owner', 'Karim Uddin', 'Nadia Islam', 'Pia Pending', 'Rahim Ahmed']);
    assert.deepEqual(await find('bob'), []);
    assert.deepEqual(await find('r'), []);
  });
});

// ---------- Sending ----------

describe('sending', () => {
  it('needs an explicit confirmation, and an audience someone in it can receive', async () => {
    const saved = await draft();
    const res = await call('post', `/admin/messages/${saved.id}/send`, 'admin', {});
    assert.deepEqual([res.status, res.body.code], [400, 'MESSAGE_CONFIRM_REQUIRED']);
    const nobody = await draft({ audience: { type: 'users', userIds: [String(ids.bob)] } });
    const empty = await call('post', `/admin/messages/${nobody.id}/send`, 'admin', { confirm: true });
    assert.deepEqual([empty.status, empty.body.code], [422, 'MESSAGE_NO_RECIPIENTS']);
    assert.deepEqual([(await details(saved.id)).status, await Notification.countDocuments()], ['draft', 0]);
  });

  it('is sent once only: twice at the same time, or sent and then sent again', async () => {
    const saved = await draft();
    const [a, b] = await Promise.all([
      call('post', `/admin/messages/${saved.id}/send`, 'admin', { confirm: true }),
      call('post', `/admin/messages/${saved.id}/send`, 'admin', { confirm: true }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [202, 409]);
    await Promise.all([processDueMessages(), processDueMessages()]);
    const again = await call('post', `/admin/messages/${saved.id}/send`, 'admin', { confirm: true });
    assert.deepEqual([again.status, again.body.code], [409, 'MESSAGE_LOCKED']);
    assert.equal((await call('patch', `/admin/messages/${saved.id}`, 'admin', MESSAGE)).status, 409);
    assert.equal((await call('delete', `/admin/messages/${saved.id}`, 'admin')).status, 409);
    assert.deepEqual([await Notification.countDocuments(), await MessageDelivery.countDocuments()], [5, 5]);
    assert.equal((await details(saved.id)).stats.recipients, 5);
  });

  it('a server that stopped halfway is taken over, from where it stopped, without sending twice', async () => {
    const saved = await draft();
    // As if a server had sent to the first two accounts, then crashed: still "sending", with an expired lock.
    const ordered = (await User.find({ role: { $in: ['customer', 'seller'] }, isActive: { $ne: false } }).sort({ _id: 1 }).select('_id').lean()).map((u) => u._id);
    await ok('post', `/admin/messages/${saved.id}/send`, 'admin', { confirm: true });
    await processDueMessages();
    await Notification.deleteMany({ user: { $in: ordered.slice(2) } });
    await MessageDelivery.deleteMany({ user: { $in: ordered.slice(2) } });
    await AdminMessage.updateOne(
      { _id: saved.id },
      { $set: { status: 'sending', cursor: ordered[1], lockedUntil: new Date(Date.now() - 1000), 'stats.recipients': 2, 'stats.inApp.sent': 2 }, $unset: { sentAt: 1 } },
    );
    assert.equal(await processDueMessages(), 1);
    const done = await details(saved.id);
    assert.deepEqual([done.status, done.stats.recipients, done.stats.inApp.sent], ['sent', 5, 5]);
    assert.deepEqual([await Notification.countDocuments(), await MessageDelivery.countDocuments()], [5, 5]);
    // Nothing left to take over.
    assert.equal(await processDueMessages(), 0);
  });

  it('settings decide on each channel, and each skip is recorded with its reason', async () => {
    await want('rahim', { inApp: true, email: true });
    await want('karim', { inApp: false, email: true });
    await want('nadia', { inApp: true, email: true });
    const sent = await broadcast({ category: 'discount', channels: BOTH, audience: { type: 'roles', roles: ['customer'] } });
    const rows = await deliveries(sent.id);
    assert.deepEqual(recipients(rows, 'inApp', 'sent'), ['Nadia Islam', 'Rahim Ahmed']);
    assert.deepEqual(recipients(rows, 'email', 'sent'), ['Karim Uddin', 'Rahim Ahmed']);
    const reasonOf = (who: string, channel: string) => rows.find((r) => r.recipient === who && r.channel === channel)?.reason;
    assert.equal(reasonOf('Karim Uddin', 'inApp'), 'Switched off in their notification settings');
    assert.equal(reasonOf('Nadia Islam', 'email'), 'No confirmed email address');
    assert.deepEqual(sent.stats, { recipients: 3, inApp: { sent: 2, skipped: 1, failed: 0 }, email: { queued: 0, sent: 2, skipped: 1, failed: 0 } });
    assert.equal(sent.status, 'sent');
  });

  it('the email is the message, escaped, with its button, a link to it on the site and the way to opt out', async () => {
    await want('rahim', { inApp: false, email: true });
    const sent = await broadcast({
      title: 'Flash sale',
      subject: 'Your flash sale starts now',
      category: 'promotional',
      channels: { inApp: false, email: true },
      audience: { type: 'users', userIds: [String(ids.rahim)] },
      content: 'Prices <b>down</b> on **phones**.\n- 20% off\n- Free delivery',
      cta: { label: 'Shop the sale', link: '/shop?sale=1' },
    });
    const [mail] = mailsTo('rahim');
    assert.ok(mail, 'emailed');
    for (const part of ['Subject: Your flash sale starts now', '<strong>phones</strong>', 'https://shop.example.com/shop?sale=1', `https://shop.example.com/messages/${sent.id}`, 'https://shop.example.com/settings/notifications'])
      assert.ok(mail.raw.includes(part), part);
    assert.ok(!mail.raw.includes('<b>down</b>'));
    const [row] = await deliveries(sent.id, '&channel=email');
    assert.deepEqual([row.status, row.email, row.attempts], ['sent', 'ra***@example.com', 1]);
    // The contents of a sent email aren't kept in the queue.
    assert.equal((await EmailJob.findOne().lean())?.data, undefined);
  });
});

// ---------- Failures and retrying ----------

describe('failed deliveries', () => {
  it('a refused email fails that delivery only: the message is partly failed', async () => {
    refusedTo.add('karim@example.com');
    const sent = await broadcast({ channels: BOTH, audience: { type: 'roles', roles: ['customer'] } });
    assert.equal(sent.status, 'partially_failed');
    assert.deepEqual(sent.stats.email, { queued: 0, sent: 1, skipped: 1, failed: 1 });
    const [failed] = await deliveries(sent.id, '&status=failed');
    assert.equal(failed.recipient, 'Karim Uddin');
    assert.match(failed.reason!, /mail server didn’t accept it/);
    assert.ok(!failed.reason!.includes('karim@example.com'), 'the address is never shown');
  });

  it('when everything tried failed, the message failed', async () => {
    refusedTo.add('rahim@example.com');
    const sent = await broadcast({ channels: { inApp: false, email: true }, audience: { type: 'users', userIds: [String(ids.rahim)] } });
    assert.equal(sent.status, 'failed');
  });

  it('retrying sends the failed ones again, and only them, once however often it is pressed', async () => {
    refusedTo.add('karim@example.com');
    const sent = await broadcast({ channels: BOTH, audience: { type: 'roles', roles: ['customer'] } });
    assert.equal(mailsTo('rahim').length, 1);
    refusedTo.clear();

    const [first, second] = await Promise.all([
      ok('post', `/admin/messages/${sent.id}/retry-failed`, 'admin'),
      ok('post', `/admin/messages/${sent.id}/retry-failed`, 'admin'),
    ]);
    assert.deepEqual([first.retried.email + second.retried.email, first.retried.inApp + second.retried.inApp], [1, 0]);
    await settle();
    assert.deepEqual([mailsTo('karim').length, mailsTo('rahim').length, await Notification.countDocuments()], [1, 1, 3]);
    const after = await details(sent.id);
    assert.deepEqual([after.status, after.stats.email], ['sent', { queued: 0, sent: 2, skipped: 1, failed: 0 }]);
    const again = await ok('post', `/admin/messages/${sent.id}/retry-failed`, 'admin');
    assert.deepEqual(again.retried, { inApp: 0, email: 0 });
    assert.match(again.notice, /Nothing failed/);
  });

  it('a retry respects settings changed since', async () => {
    await want('rahim', { inApp: false, email: true });
    refusedTo.add('rahim@example.com');
    const sent = await broadcast({ category: 'promotional', channels: { inApp: false, email: true }, audience: { type: 'users', userIds: [String(ids.rahim)] } });
    assert.equal(sent.status, 'failed');
    refusedTo.clear();
    await NotificationPreference.updateOne({ userId: ids.rahim }, { $set: { 'preferences.promotionalOffers.email': false } });
    await ok('post', `/admin/messages/${sent.id}/retry-failed`, 'admin');
    await settle();
    const [row] = await deliveries(sent.id);
    assert.deepEqual([row.status, row.reason, mailsTo('rahim').length], ['skipped', 'Switched off in their notification settings', 0]);
  });

  it('can’t retry a message that wasn’t sent', async () => {
    const saved = await draft();
    const res = await call('post', `/admin/messages/${saved.id}/retry-failed`, 'admin');
    assert.deepEqual([res.status, res.body.code], [409, 'MESSAGE_LOCKED']);
  });
});

// ---------- Scheduling ----------

describe('scheduling', () => {
  const inAnHour = () => new Date(Date.now() + 3_600_000).toISOString();

  it('waits for its time, is sent once when due, and not before', async () => {
    const saved = await draft();
    const past = await call('post', `/admin/messages/${saved.id}/schedule`, 'admin', { confirm: true, scheduledAt: new Date(Date.now() - 60_000).toISOString() });
    assert.equal(past.status, 400);
    const res = await ok('post', `/admin/messages/${saved.id}/schedule`, 'admin', { confirm: true, scheduledAt: inAnHour() });
    assert.equal(res.message.status, 'scheduled');
    assert.equal(await processDueMessages(), 0);
    assert.equal(await Notification.countDocuments(), 0);

    // Still editable while it waits, and it stays scheduled.
    const edited = await ok('patch', `/admin/messages/${saved.id}`, 'admin', { ...MESSAGE, title: 'Weekend update (edited)' });
    assert.equal(edited.message.status, 'scheduled');

    await AdminMessage.updateOne({ _id: saved.id }, { $set: { scheduledAt: new Date(Date.now() - 1000) } });
    await Promise.all([processDueMessages(), processDueMessages()]);
    assert.equal(await processDueMessages(), 0);
    const done = await details(saved.id);
    assert.deepEqual([done.status, done.stats.inApp.sent, await Notification.countDocuments()], ['sent', 5, 5]);
    const [n] = (await ok('get', '/notifications', 'rahim')).notifications;
    assert.equal(n.title, 'Weekend update (edited)');
  });

  it('a cancelled one is never sent, and can be edited back into a draft or deleted', async () => {
    const saved = await draft();
    await ok('post', `/admin/messages/${saved.id}/schedule`, 'admin', { confirm: true, scheduledAt: inAnHour() });
    assert.equal((await ok('post', `/admin/messages/${saved.id}/cancel`, 'admin')).message.status, 'cancelled');
    await AdminMessage.updateOne({ _id: saved.id }, { $set: { scheduledAt: new Date(Date.now() - 1000) } });
    assert.equal(await processDueMessages(), 0);
    assert.equal(await Notification.countDocuments(), 0);
    assert.equal((await call('post', `/admin/messages/${saved.id}/cancel`, 'admin')).status, 409);
    assert.equal((await ok('patch', `/admin/messages/${saved.id}`, 'admin', MESSAGE)).message.status, 'draft');
    await ok('delete', `/admin/messages/${saved.id}`, 'admin');
  });
});

// ---------- The recipient, the list, the audit log ----------

describe('the recipient’s copy', () => {
  it('opens from the notification, is marked read, and is only for those it was sent to', async () => {
    const sent = await broadcast({ audience: { type: 'roles', roles: ['customer'] }, cta: { label: 'Open the shop', link: '/shop' } });
    const before = (await ok('get', '/notifications/unread-count', 'rahim')).unread;
    const { message } = await ok('get', `/messages/${sent.id}`, 'rahim');
    assert.deepEqual([message.title, message.content, message.cta.link, message.isRead], ['Weekend update', MESSAGE.content, '/shop', false]);
    const read = await ok('patch', `/messages/${sent.id}/read`, 'rahim');
    assert.equal(read.unread, before - 1);
    assert.equal((await ok('get', `/messages/${sent.id}`, 'rahim')).message.isRead, true);

    // Not sent to a seller, nor to the admin as a recipient: it doesn't exist for them.
    for (const who of ['gazi', 'admin'] as const) {
      const res = await call('get', `/messages/${sent.id}`, who);
      assert.deepEqual([res.status, res.body.code], [404, 'MESSAGE_NOT_FOUND'], who);
    }
    assert.equal((await call('get', `/messages/${sent.id}`)).status, 401);
    // A draft can't be opened by anyone through this.
    const unsent = await draft();
    assert.equal((await call('get', `/messages/${unsent.id}`, 'rahim')).status, 404);
  });
});

describe('the list', () => {
  it('filters by status and searches, with counts, the overview, and the old announcements', async () => {
    await AdminMessage.collection.insertOne({ category: 'promotions', audience: 'customers', title: 'Old winter sale', message: 'An old announcement.', recipients: 3, emails: 1, createdAt: new Date('2026-01-10'), updatedAt: new Date('2026-01-10') });
    await broadcast({ title: 'Spring arrivals' });
    await draft({ title: 'Summer plans' });
    const page = async (query: string) => ok('get', `/admin/messages?${query}`, 'admin');
    const all = await page('');
    assert.deepEqual(all.messages.map((m: { title: string }) => m.title), ['Summer plans', 'Spring arrivals', 'Old winter sale']);
    assert.deepEqual([all.counts.all, all.counts.sent, all.counts.draft], [3, 2, 1]);
    const old = all.messages[2];
    assert.deepEqual([old.legacy, old.status, old.audienceLabel, old.stats.recipients], [true, 'sent', 'All customers', 3]);
    assert.deepEqual((await page('status=sent&q=winter')).messages.map((m: { title: string }) => m.title), ['Old winter sale']);
    assert.deepEqual((await page('status=draft')).messages.map((m: { title: string }) => m.title), ['Summer plans']);
    assert.equal((await page('from=2026-01-01&to=2026-01-31')).total, 1);
    assert.deepEqual([all.overview.messagesSent, all.overview.inAppSent, all.overview.emailsQueued], [2, 8, 1]);
  });
});

describe('audit log', () => {
  it('records who drafted, scheduled, cancelled, sent and retried what', async () => {
    const saved = await draft();
    await ok('post', `/admin/messages/${saved.id}/schedule`, 'admin', { confirm: true, scheduledAt: new Date(Date.now() + 3_600_000).toISOString() });
    await ok('post', `/admin/messages/${saved.id}/cancel`, 'admin');
    await sendNow(saved.id);
    await ok('post', `/admin/messages/${saved.id}/retry-failed`, 'admin');
    await new Promise((r) => setTimeout(r, 100));
    const logs = await AuditLog.find({ resourceId: saved.id }).sort({ createdAt: 1, _id: 1 }).lean();
    assert.deepEqual(
      logs.map((l) => l.action),
      ['message.created', 'message.scheduled', 'message.cancelled', 'message.sent', 'message.retried'],
    );
    assert.ok(logs.every((l) => String(l.userId) === String(ids.admin)));
  });
});
