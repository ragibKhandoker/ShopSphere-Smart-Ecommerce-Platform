// Live notifications over Socket.IO: who may connect, who gets what, and that nothing comes twice
// (docs/NOTIFICATIONS.md, "Live").
//
//   npm test
//
// In-memory MongoDB, and a real Socket.IO server on a free port.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import type { NotificationCountEvent, NotificationNewEvent } from '@shopsphere/shared';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { io as connectClient, type Socket } from 'socket.io-client';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  NOTIFICATION_WRITE_RATE_LIMIT: '100000',
});
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { attachRealtime } = await import('../src/config/socket.ts');
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: User } = await import('../src/models/User.js');
const { notify, notifyMany } = await import('../src/services/notifications.ts');
const { setRealtimeServer } = await import('../src/services/realtime.ts');

type Who = 'alice' | 'bob';
const PASSWORD = 'Secret123';
const ids = {} as Record<Who, string>;
const tokens = {} as Record<Who, string>;

let mongod: MongoMemoryServer;
let server: http.Server;
let ioServer: ReturnType<typeof attachRealtime>;
let url: string;
const open: Socket[] = [];

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User, Notification].map((m) => (m as unknown as mongoose.Model<unknown>).init()));
  server = http.createServer(app);
  ioServer = attachRealtime(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await ioServer.close();
  setRealtimeServer(null);
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Notification.deleteMany({})]);
  for (const who of ['alice', 'bob'] as Who[]) {
    const user = await User.create({ name: who, email: `${who}@example.com`, password: PASSWORD, role: 'customer', isEmailVerified: true });
    ids[who] = String(user._id);
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
  // Sign-ins from a new device make notifications of their own: start from none.
  await wait(50);
  await Notification.deleteMany({});
});
afterEach(() => {
  for (const s of open.splice(0)) s.disconnect();
});

// ---------- Helpers ----------

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const socketFor = (token: string | undefined, headers: Record<string, string> = {}) => {
  const s = connectClient(url, {
    auth: token === undefined ? {} : { token },
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    extraHeaders: headers,
  });
  open.push(s);
  return s;
};

/** Connects, or rejects with the server's reason (the error message). */
const connect = (s: Socket) =>
  new Promise<Socket>((resolve, reject) => {
    s.once('connect', () => resolve(s));
    s.once('connect_error', (err) => reject(err));
  });

const connected = (who: Who) => connect(socketFor(tokens[who]));

const refusal = async (s: Socket) => {
  try {
    await connect(s);
  } catch (err) {
    return (err as Error).message;
  }
  assert.fail('the connection should have been refused');
};

/** Everything an event delivers to this socket from now on. */
const collect = <T>(s: Socket, event: string) => {
  const got: T[] = [];
  s.on(event, (payload: T) => got.push(payload));
  return got;
};

const NOTICE = { type: 'order_shipped', title: 'Your order is on its way', message: 'Order #SS-1001 has been shipped.', link: '/my-orders' } as const;

// ---------- Tests ----------

describe('connecting', () => {
  it('refuses a connection without a token', async () => {
    assert.equal(await refusal(socketFor(undefined)), 'NO_TOKEN');
  });

  it('refuses a token that is not ours', async () => {
    assert.equal(await refusal(socketFor('not-a-jwt')), 'TOKEN_INVALID');
    const forged = jwt.sign({ sid: 'x', role: 'customer', typ: 'access' }, 'another-secret', { subject: ids.alice, issuer: 'shopsphere-api' });
    assert.equal(await refusal(socketFor(forged)), 'TOKEN_INVALID');
  });

  it('refuses an expired token, so the browser knows to renew it', async () => {
    const { sid } = jwt.decode(tokens.alice) as { sid: string };
    const expired = jwt.sign({ sid, role: 'customer', typ: 'access', exp: Math.floor(Date.now() / 1000) - 60 }, process.env.JWT_ACCESS_SECRET!, {
      subject: ids.alice,
      issuer: 'shopsphere-api',
    });
    assert.equal(await refusal(socketFor(expired)), 'TOKEN_EXPIRED');
  });

  it('refuses a token whose session was signed out', async () => {
    const res = await request(app).post('/api/v1/auth/logout-all').set('Authorization', `Bearer ${tokens.alice}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(await refusal(socketFor(tokens.alice)), 'SESSION_REVOKED');
  });

  it('refuses pages of other websites', async () => {
    await assert.rejects(connect(socketFor(tokens.alice, { origin: 'https://evil.example' })));
    // The site itself (in development: any localhost port) may connect.
    await connect(socketFor(tokens.alice, { origin: 'http://localhost:5173' }));
  });

  it('closes the open connections of a session when it is signed out', async () => {
    const s = await connected('alice');
    const closed = new Promise<string>((resolve) => s.once('disconnect', resolve));
    await request(app).post('/api/v1/auth/logout-all').set('Authorization', `Bearer ${tokens.alice}`).expect(200);
    assert.equal(await closed, 'io server disconnect');
  });
});

describe('notification:new', () => {
  it('reaches every open tab of the account at once, and nobody else', async () => {
    const [tab1, tab2, other] = await Promise.all([connected('alice'), connected('alice'), connected('bob')]);
    const [got1, got2, gotOther] = [tab1, tab2, other].map((s) => collect<NotificationNewEvent>(s, 'notification:new'));

    assert.equal(await notify(ids.alice, 'order:1:shipped', NOTICE), true);
    await wait(100);

    assert.equal(got1.length, 1);
    assert.equal(got2.length, 1);
    assert.equal(gotOther.length, 0);
    const { notification, unread } = got1[0];
    assert.equal(unread, 1);
    assert.equal(notification.title, NOTICE.title);
    assert.equal(notification.isRead, false);
    assert.equal(notification.link, '/my-orders');
    // The same fields as GET /api/v1/notifications, and nothing about the account.
    const stored = (await request(app).get('/api/v1/notifications').set('Authorization', `Bearer ${tokens.alice}`)).body.notifications[0];
    assert.deepEqual(notification, stored);
    assert.ok(!('user' in notification) && !('key' in notification));
  });

  it('an announcement reaches each account once, with its own unread count', async () => {
    const [alice, bob] = await Promise.all([connected('alice'), connected('bob')]);
    const [gotAlice, gotBob] = [alice, bob].map((s) => collect<NotificationNewEvent>(s, 'notification:new'));
    await notify(ids.alice, 'order:1:shipped', NOTICE);
    await wait(100);
    const offer = { type: 'system_update', title: 'Winter sale', message: 'Up to 30% off this week.', link: '/shop' } as const;
    assert.equal((await notifyMany([ids.alice, ids.bob], 'announcement:1', offer)).saved, 2);
    assert.equal((await notifyMany([ids.alice, ids.bob], 'announcement:1', offer)).saved, 0);
    await wait(100);
    assert.deepEqual(gotAlice.map((e) => [e.notification.title, e.unread]), [[NOTICE.title, 1], ['Winter sale', 2]]);
    assert.deepEqual(gotBob.map((e) => [e.notification.category, e.unread]), [['system', 1]]);
  });

  it('is sent once for an event that is reported twice', async () => {
    const s = await connected('alice');
    const got = collect<NotificationNewEvent>(s, 'notification:new');
    await Promise.all([notify(ids.alice, 'order:1:shipped', NOTICE), notify(ids.alice, 'order:1:shipped', NOTICE)]);
    await notify(ids.alice, 'order:1:shipped', NOTICE);
    await wait(100);
    assert.equal(got.length, 1);
    assert.equal(await Notification.countDocuments({ user: ids.alice }), 1);
  });

  it('is kept for an account that is offline, and nothing is sent again on reconnecting', async () => {
    await notify(ids.alice, 'order:1:shipped', NOTICE);

    const s = await connected('alice');
    const got = collect<NotificationNewEvent>(s, 'notification:new');
    s.disconnect();
    s.connect();
    await new Promise((r) => s.once('connect', r));
    await wait(100);

    assert.equal(got.length, 0);
    const list = await request(app).get('/api/v1/notifications').set('Authorization', `Bearer ${tokens.alice}`);
    assert.equal(list.body.total, 1);
    assert.equal(list.body.notifications[0].title, NOTICE.title);
  });

  it("can't be listened to for somebody else, whatever the browser sends", async () => {
    const s = await connected('bob');
    const got = collect<NotificationNewEvent>(s, 'notification:new');
    // There is no event for joining a room: these do nothing.
    s.emit('join', `user:${ids.alice}`);
    s.emit('subscribe', { room: `user:${ids.alice}`, userId: ids.alice });
    await wait(50);
    await notify(ids.alice, 'order:1:shipped', NOTICE);
    await wait(100);
    assert.equal(got.length, 0);
    assert.equal(s.connected, true);
  });
});

describe('notification:count', () => {
  it('tells the other tabs when notifications are read or deleted', async () => {
    await notify(ids.alice, 'a', NOTICE);
    await notify(ids.alice, 'b', NOTICE);
    const [s, other] = await Promise.all([connected('alice'), connected('bob')]);
    const got = collect<NotificationCountEvent>(s, 'notification:count');
    const gotOther = collect<NotificationCountEvent>(other, 'notification:count');
    const auth = { Authorization: `Bearer ${tokens.alice}` };

    const [first] = (await request(app).get('/api/v1/notifications').set(auth)).body.notifications;
    await request(app).patch(`/api/v1/notifications/${first.id}/read`).set(auth).expect(200);
    await request(app).patch('/api/v1/notifications/mark-all-read').set(auth).expect(200);
    await request(app).delete(`/api/v1/notifications/${first.id}`).set(auth).expect(200);
    await wait(100);

    assert.deepEqual(got.map((e) => e.unread), [1, 0, 0]);
    assert.equal(gotOther.length, 0);
  });

  it("can't read or change somebody else's notification", async () => {
    await notify(ids.alice, 'a', NOTICE);
    const [mine] = (await request(app).get('/api/v1/notifications').set('Authorization', `Bearer ${tokens.alice}`)).body.notifications;
    const bob = { Authorization: `Bearer ${tokens.bob}` };
    assert.equal((await request(app).get('/api/v1/notifications').set(bob)).body.total, 0);
    assert.equal((await request(app).patch(`/api/v1/notifications/${mine.id}/read`).set(bob)).status, 404);
    assert.equal((await request(app).delete(`/api/v1/notifications/${mine.id}`).set(bob)).status, 404);
    assert.equal((await Notification.findById(mine.id))?.readAt, null);
  });
});
