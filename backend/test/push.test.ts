// Push notifications (docs/PUSH_NOTIFICATIONS.md): registering devices, whose they are, what is sent to Firebase
// and when, what happens to tokens Firebase refuses, and that the inbox never depends on Firebase.
//
//   npm test
//
// In-memory MongoDB. Firebase itself is replaced by a stand-in that records what would have been sent: these
// tests check ShopSphere's side, not Google's (a real delivery needs a Firebase project, see the docs).

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import type { BatchResponse, MulticastMessage } from 'firebase-admin/messaging';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  PUSH_DEVICE_RATE_LIMIT: '100000',
  PUSH_TEST_RATE_LIMIT: '100000',
  NOTIFICATION_WRITE_RATE_LIMIT: '100000',
});
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET']) delete process.env[name];

// ---------- Firebase stand-in ----------

let configured = true;
let firebaseDown = false;
const sent: MulticastMessage[] = [];
/** What Firebase answers for one token; by default it is delivered. */
let answer: (token: string) => { success: true } | { success: false; error: { code: string } } = () => ({ success: true });

mock.module(new URL('../src/config/firebase.ts', import.meta.url).href, {
  namedExports: {
    isPushConfigured: () => configured,
    describePush: () => {},
    firebaseMessaging: async () =>
      configured
        ? {
            sendEachForMulticast: async (message: MulticastMessage): Promise<BatchResponse> => {
              if (firebaseDown) throw Object.assign(new Error('socket hang up'), { code: 'app/network-error' });
              sent.push(message);
              const responses = message.tokens.map(answer) as BatchResponse['responses'];
              const successCount = responses.filter((r) => r.success).length;
              return { responses, successCount, failureCount: responses.length - successCount };
            },
          }
        : null,
  },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: PushDevice } = await import('../src/models/PushDevice.ts');
const { default: RefreshToken } = await import('../src/models/RefreshToken.ts');
const { notify } = await import('../src/services/notifications.ts');
const { pushesSettled, pushToRole } = await import('../src/services/pushNotifications.ts');
const { tellAdminsSellerApplied } = await import('../src/services/accountNotifications.ts');
const { pushPayloadOf, safePath } = await import('../src/views/notifications/push.ts');

type Who = 'rahim' | 'karim' | 'gadget' | 'admin';
const PEOPLE: Record<Who, { name: string; role: string; shop?: string }> = {
  rahim: { name: 'Rahim Ahmed', role: 'customer' },
  karim: { name: 'Karim Uddin', role: 'customer' },
  gadget: { name: 'Gazi Seller', role: 'seller', shop: 'Gadget House' },
  admin: { name: 'Admin User', role: 'admin' },
};
const PASSWORD = 'Secret123';
const ids = {} as Record<Who, string>;
const tokens = {} as Record<Who, string>;
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
/** Looks like what Firebase hands a browser. */
const fcmToken = (n = crypto.randomBytes(8).toString('hex')) => `fcm_${n}:APA91b${'x'.repeat(120)}`;

const signIn = async (who: Who) => {
  const res = await request(app).post('/api/v1/auth/login').set('User-Agent', CHROME).send({ email: `${who}@example.com`, password: PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.accessToken as string;
};

type Method = 'get' | 'post' | 'delete';
const call = (method: Method, url: string, who?: Who | string, body?: object) => {
  const req = request(app)[method](`/api/v1/notifications${url}`).set('User-Agent', CHROME);
  if (who) req.set('Authorization', `Bearer ${who in tokens ? tokens[who as Who] : who}`);
  return body ? req.send(body) : req;
};
const register = async (who: Who, token = fcmToken(), platform = 'web', extra: object = {}) => {
  const res = await call('post', '/push/devices', who, { token, platform, ...extra });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { token, device: res.body.device as { id: string; deviceName: string; current: boolean }, push: res.body.push };
};
const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await pushesSettled();
    await new Promise((r) => setTimeout(r, 5));
  }
};
const notice = (title = 'Your order has shipped') => ({ type: 'order_shipped' as const, title, message: 'Order #SS-1 is on its way.', link: '/my-orders' });

let mongod: MongoMemoryServer;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User, Notification, PushDevice, RefreshToken].map((m) => (m as unknown as mongoose.Model<unknown>).init()));
});
after(async () => {
  await flush();
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await flush();
  configured = true;
  firebaseDown = false;
  answer = () => ({ success: true });
  await Promise.all([User, PushDevice, RefreshToken].map((m) => (m as unknown as mongoose.Model<unknown>).deleteMany({})));
  for (const [who, { name, role, shop }] of Object.entries(PEOPLE) as [Who, (typeof PEOPLE)[Who]][]) {
    const user = await User.create({
      name,
      email: `${who}@example.com`,
      password: PASSWORD,
      role,
      isEmailVerified: true,
      ...(shop && { seller: { shopName: shop, slug: 'gadget-house', status: 'approved', businessType: 'individual', appliedAt: new Date() } }),
    });
    ids[who] = String(user._id);
    tokens[who] = await signIn(who);
  }
  await flush();
  await Notification.deleteMany({});
  sent.length = 0;
});

describe('registering a device', () => {
  it('needs a signed-in account', async () => {
    assert.equal((await call('get', '/push')).status, 401);
    assert.equal((await call('post', '/push/devices', undefined, { token: fcmToken(), platform: 'web' })).status, 401);
    assert.equal((await call('post', '/push/test')).status, 401);
  });

  it('adds the device to the account that is signed in, named after the browser', async () => {
    const { device, push } = await register('rahim');
    assert.equal(device.deviceName, 'Chrome on Windows');
    assert.equal(device.current, true);
    assert.equal(push.configured, true);
    assert.equal(push.devices.length, 1);
    const saved = await PushDevice.findOne({ userId: ids.rahim }).select('+token').lean();
    assert.ok(saved?.isActive);
    // The token never goes back to the page.
    assert.doesNotMatch(JSON.stringify((await call('get', '/push', 'rahim')).body), /APA91b/);
  });

  it('cannot be aimed at another account: whose it is comes only from the access token', async () => {
    const res = await call('post', '/push/devices', 'rahim', { token: fcmToken(), platform: 'web', userId: ids.karim });
    assert.equal(res.status, 400);
    assert.equal(await PushDevice.countDocuments({ userId: ids.karim }), 0);
  });

  it('refuses tokens, platforms and names that are not what they should be', async () => {
    for (const body of [
      {},
      { platform: 'web' },
      { token: 'short', platform: 'web' },
      { token: `${fcmToken()} <script>`, platform: 'web' },
      { token: 'x'.repeat(4097), platform: 'web' },
      { token: fcmToken(), platform: 'ios' },
      { token: fcmToken(), platform: 'web', deviceName: '<b>Phone</b>' },
      { token: fcmToken(), platform: 'web', deviceName: 'x'.repeat(61) },
      { token: 12345, platform: 'web' },
    ]) {
      const res = await call('post', '/push/devices', 'rahim', body);
      assert.equal(res.status, 400, `${JSON.stringify(body).slice(0, 80)} → ${res.status}`);
    }
    assert.equal(await PushDevice.countDocuments(), 0);
  });

  it('keeps one device per token: the same browser signing in to another account moves it there', async () => {
    const { token } = await register('rahim');
    await register('karim', token);
    assert.equal(await PushDevice.countDocuments({ token }), 1);
    assert.equal((await call('get', '/push', 'rahim')).body.push.devices.length, 0);
    assert.equal((await call('get', '/push', 'karim')).body.push.devices.length, 1);
  });

  it('replaces the old token when the browser gets a new one', async () => {
    const first = await register('rahim');
    const second = await register('rahim');
    const old = await PushDevice.findById(first.device.id).lean();
    assert.equal(old?.isActive, false);
    assert.equal(old?.endedReason, 'replaced');
    assert.deepEqual(second.push.devices.map((d: { id: string }) => d.id), [second.device.id]);
  });

  it('keeps several devices of one account, each with its own session', async () => {
    await register('rahim');
    tokens.rahim = await signIn('rahim');
    await register('rahim', fcmToken(), 'android', { deviceName: 'Pixel 8' });
    const { devices } = (await call('get', '/push', 'rahim')).body.push;
    assert.equal(devices.length, 2);
    assert.deepEqual(devices.map((d: { current: boolean }) => d.current).sort(), [false, true]);
    assert.ok(devices.some((d: { deviceName: string; platform: string }) => d.deviceName === 'Pixel 8' && d.platform === 'android'));
  });

  it('is refused while push notifications are not set up on the server', async () => {
    configured = false;
    const res = await call('post', '/push/devices', 'rahim', { token: fcmToken(), platform: 'web' });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'PUSH_NOT_CONFIGURED');
    assert.equal((await call('get', '/push', 'rahim')).body.push.configured, false);
  });

  it('is rate limited per account', async () => {
    process.env.PUSH_DEVICE_RATE_LIMIT = '3';
    try {
      for (let i = 0; i < 3; i++) await register('karim');
      const res = await call('post', '/push/devices', 'karim', { token: fcmToken(), platform: 'web' });
      assert.equal(res.status, 429);
      assert.equal(res.body.code, 'RATE_LIMITED');
    } finally {
      process.env.PUSH_DEVICE_RATE_LIMIT = '100000';
    }
  });
});

describe('turning a device off', () => {
  it('switches off the account’s own device', async () => {
    const { device } = await register('rahim');
    const res = await call('delete', `/push/devices/${device.id}`, 'rahim');
    assert.equal(res.status, 200);
    assert.equal(res.body.push.devices.length, 0);
    const saved = await PushDevice.findById(device.id).lean();
    assert.equal(saved?.isActive, false);
    assert.equal(saved?.endedReason, 'disabled');
  });

  it('cannot touch someone else’s device: it looks like one that does not exist', async () => {
    const { device } = await register('rahim');
    const res = await call('delete', `/push/devices/${device.id}`, 'karim');
    assert.equal(res.status, 404);
    assert.equal((await PushDevice.findById(device.id).lean())?.isActive, true);
    assert.equal((await call('delete', '/push/devices/not-an-id', 'karim')).status, 400);
  });
});

describe('sending', () => {
  it('pushes a notification once it is in the inbox, with what the page needs to open it', async () => {
    const { token } = await register('rahim');
    await notify(ids.rahim, 'order:1:shipped', notice());
    await flush();
    assert.equal(sent.length, 1);
    const [message] = sent;
    assert.deepEqual(message.tokens, [token]);
    const saved = await Notification.findOne({ user: ids.rahim }).lean();
    assert.deepEqual(message.data, {
      notificationId: String(saved?._id),
      type: 'order_shipped',
      title: 'Your order has shipped',
      body: 'Order #SS-1 is on its way.',
      url: '/my-orders',
      entityId: '',
    });
    // Data only to a browser: the site's service worker shows it, so it is never shown twice.
    assert.equal((message as { notification?: unknown }).notification, undefined);
    assert.equal(message.webpush?.headers?.Urgency, 'high');
    assert.ok((await PushDevice.findOne({ token }).lean())?.lastSuccessAt);
  });

  it('pushes the same event only once', async () => {
    await register('rahim');
    await notify(ids.rahim, 'order:1:shipped', notice());
    await notify(ids.rahim, 'order:1:shipped', notice());
    await flush();
    assert.equal(sent.length, 1);
  });

  it('pushes nothing that the account switched off', async () => {
    await register('rahim');
    await request(app).patch('/api/v1/notifications/preferences').set('Authorization', `Bearer ${tokens.rahim}`).send({ orderUpdates: { inApp: false } });
    await notify(ids.rahim, 'order:1:shipped', notice());
    await flush();
    assert.equal(sent.length, 0);
  });

  it('sends nothing when push notifications are not set up, and the inbox works as before', async () => {
    await register('rahim');
    configured = false;
    await notify(ids.rahim, 'order:1:shipped', notice());
    await flush();
    assert.equal(sent.length, 0);
    assert.equal(await Notification.countDocuments({ user: ids.rahim }), 1);
  });

  it('keeps the notification in the inbox when Firebase cannot be reached', async () => {
    const { token } = await register('rahim');
    firebaseDown = true;
    await notify(ids.rahim, 'order:1:shipped', notice());
    await flush();
    const inbox = (await call('get', '', 'rahim')).body.notifications;
    assert.equal(inbox.length, 1);
    const device = await PushDevice.findOne({ token }).lean();
    // The device is fine: it is tried again with the next notification.
    assert.equal(device?.isActive, true);
    assert.equal(device?.lastError, 'unavailable');
  });

  it('switches off tokens Firebase says are gone, and keeps those that failed for a while', async () => {
    const gone = await register('rahim');
    tokens.rahim = await signIn('rahim');
    const busy = await register('rahim');
    answer = (t) =>
      t === gone.token
        ? { success: false, error: { code: 'messaging/registration-token-not-registered' } }
        : { success: false, error: { code: 'messaging/internal-error' } };
    await notify(ids.rahim, 'order:1:shipped', notice());
    await flush();
    const dead = await PushDevice.findOne({ token: gone.token }).lean();
    assert.equal(dead?.isActive, false);
    assert.equal(dead?.endedReason, 'invalid_token');
    const alive = await PushDevice.findOne({ token: busy.token }).lean();
    assert.equal(alive?.isActive, true);
    assert.equal(alive?.lastError, 'messaging/internal-error');
    // The gone one isn't tried again.
    sent.length = 0;
    answer = () => ({ success: true });
    await notify(ids.rahim, 'order:1:delivered', notice('Delivered'));
    await flush();
    assert.deepEqual(sent[0].tokens, [busy.token]);
  });

  it('sends nothing to a device whose session was signed out', async () => {
    const { token } = await register('rahim');
    const res = await request(app).post('/api/v1/auth/logout-all').set('Authorization', `Bearer ${tokens.rahim}`);
    assert.ok(res.status < 300, JSON.stringify(res.body));
    await notify(ids.rahim, 'order:1:shipped', notice());
    await flush();
    assert.equal(sent.length, 0);
    assert.equal((await PushDevice.findOne({ token }).lean())?.endedReason, 'signed_out');
  });

  it('gives Android a notification block on the app’s channel', async () => {
    await register('rahim', fcmToken(), 'android', { deviceName: 'Pixel 8' });
    await notify(ids.rahim, 'order:1:shipped', notice());
    await flush();
    const android = sent[0].android;
    assert.equal(android?.priority, 'high');
    assert.equal(android?.notification?.channelId, 'shopsphere_updates');
    assert.equal(android?.notification?.title, 'Your order has shipped');
  });

  it('sends in batches Firebase accepts (500 tokens at most)', async () => {
    const { device } = await register('rahim');
    const session = (await PushDevice.findById(device.id).lean())!.sessionId;
    await PushDevice.insertMany(
      Array.from({ length: 500 }, (_, i) => ({ userId: ids.rahim, token: fcmToken(`bulk${i}`), platform: 'web', deviceName: 'Chrome', sessionId: session, isActive: true, lastUsedAt: new Date() })),
    );
    await notify(ids.rahim, 'order:1:shipped', notice());
    await flush();
    assert.deepEqual(sent.map((m) => m.tokens.length), [500, 1]);
  });

  it('reaches everyone with a role, and nobody else', async () => {
    await register('rahim');
    await register('gadget');
    const result = await pushToRole('seller', pushPayloadOf({ _id: 'x', type: 'promotion', title: 'Seller news', message: 'Hi' }));
    assert.deepEqual(result, { sent: 1, failed: 0 });
    assert.equal(sent.length, 1);
  });
});

describe('what a push says', () => {
  it('keeps private things off the lock screen', () => {
    const p = pushPayloadOf({ _id: 'n1', type: 'security_alert', title: 'New sign-in', message: 'From 203.0.113.9 in Dhaka on Chrome' });
    assert.doesNotMatch(p.body, /203\.0\.113\.9|Dhaka/);
    assert.match(pushPayloadOf({ _id: 'n2', type: 'new_message', title: 'Karim', message: 'my phone is 01711111111' }).body, /new message/);
  });

  it('only ever links to a page of this site', () => {
    for (const bad of ['https://evil.example/', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/a b', `/${'a'.repeat(300)}`, '', null]) {
      assert.equal(safePath(bad), '/account/notifications', String(bad));
    }
    assert.equal(safePath('/my-orders/65f0c0ffee?tab=items#top'), '/my-orders/65f0c0ffee?tab=items#top');
  });

  it('carries the order or product it is about', () => {
    const order = new mongoose.Types.ObjectId();
    assert.equal(pushPayloadOf({ _id: 'n', type: 'order_shipped', title: 't', message: 'm', order }).entityId, String(order));
  });
});

describe('the test notification', () => {
  it('needs a device first', async () => {
    const res = await call('post', '/push/test', 'rahim');
    assert.equal(res.status, 409);
    assert.equal(res.body.code, 'PUSH_NO_DEVICES');
  });

  it('goes to the account’s own devices only', async () => {
    const mine = await register('gadget');
    await register('rahim');
    const res = await call('post', '/push/test', 'gadget');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.sent, 1);
    assert.deepEqual(sent[0].tokens, [mine.token]);
    assert.equal(sent[0].data?.url, '/seller/notifications');
  });

  it('says so when push notifications are not set up', async () => {
    configured = false;
    assert.equal((await call('post', '/push/test', 'rahim')).status, 503);
  });
});

describe('admins', () => {
  it('are told about a new seller application, in the inbox and by push, once', async () => {
    const { token } = await register('admin');
    await tellAdminsSellerApplied(ids.gadget, 'Gadget House');
    await tellAdminsSellerApplied(ids.gadget, 'Gadget House');
    await flush();
    const inbox = await Notification.find({ user: ids.admin, type: 'seller_applied' }).lean();
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].link, '/admin/sellers');
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].tokens, [token]);
    assert.equal(sent[0].data?.type, 'seller_applied');
    // Nobody else gets it.
    assert.equal(await Notification.countDocuments({ type: 'seller_applied', user: { $ne: ids.admin } }), 0);
  });

  it('are told again when a rejected seller applies again', async () => {
    await tellAdminsSellerApplied(ids.gadget, 'Gadget House');
    await tellAdminsSellerApplied(ids.gadget, 'Gadget House', '2');
    assert.equal(await Notification.countDocuments({ user: ids.admin, type: 'seller_applied' }), 2);
  });
});
