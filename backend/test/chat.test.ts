// Customer–seller chat: the REST API, the live connection, delivery and read receipts, typing, presence and
// the notification it leaves (docs/CHAT.md).
//
//   npm test
//
// In-memory MongoDB, and a real Socket.IO server on a free port.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import type { ChatMessage, MessageNewEvent, MessageStatusEvent, PresenceEvent, TypingEvent } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { io as connectClient, type Socket } from 'socket.io-client';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  CHAT_WRITE_RATE_LIMIT: '100000',
  CHAT_MESSAGE_RATE_LIMIT: '1000',
  CHAT_OFFLINE_AFTER_MS: '150',
});
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { attachRealtime } = await import('../src/config/socket.ts');
const { default: Conversation } = await import('../src/models/Conversation.ts');
const { default: Message } = await import('../src/models/Message.ts');
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Product } = await import('../src/models/Product.js');
const { default: User } = await import('../src/models/User.js');
const { resetChatFloods } = await import('../src/services/chat.ts');
const { setRealtimeServer } = await import('../src/services/realtime.ts');
const { forgetPresence } = await import('../src/sockets/chatSocket.ts');

type Who = 'rahim' | 'karim' | 'gadget' | 'books' | 'pending';
const PASSWORD = 'Secret123';
const PEOPLE: Record<Who, { name: string; role: string; shop?: string; status?: string }> = {
  rahim: { name: 'Rahim Ahmed', role: 'customer' },
  karim: { name: 'Karim Uddin', role: 'customer' },
  gadget: { name: 'Gazi Seller', role: 'seller', shop: 'Gadget House', status: 'approved' },
  books: { name: 'Bina Seller', role: 'seller', shop: 'Book Corner', status: 'approved' },
  pending: { name: 'Polash Seller', role: 'seller', shop: 'New Shop', status: 'pending' },
};
const ids = {} as Record<Who, string>;
const tokens = {} as Record<Who, string>;
const products = { phone: '', book: '' };

let mongod: MongoMemoryServer;
let server: http.Server;
let ioServer: ReturnType<typeof attachRealtime>;
let url: string;
const open: Socket[] = [];

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User, Conversation, Message, Notification, Product, Order].map((m) => (m as unknown as mongoose.Model<unknown>).init()));
  server = http.createServer(app);
  ioServer = attachRealtime(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  for (const [who, { name, role, shop, status }] of Object.entries(PEOPLE) as [Who, (typeof PEOPLE)[Who]][]) {
    const user = await User.create({
      name,
      email: `${who}@example.com`,
      password: PASSWORD,
      role,
      isEmailVerified: true,
      ...(shop && { seller: { shopName: shop, slug: shop.toLowerCase().replace(' ', '-'), status, businessType: 'individual', appliedAt: new Date() } }),
    });
    ids[who] = String(user._id);
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
  const item = (title: string, seller: Who) =>
    Product.create({ title, brand: 'Generic', category: 'phones', price: 1500, stock: 5, image: 'https://example.com/p.jpg', seller: ids[seller] });
  products.phone = String((await item('Galaxy Phone', 'gadget'))._id);
  products.book = String((await item('Story Book', 'books'))._id);
});
after(async () => {
  forgetPresence();
  await ioServer.close();
  setRealtimeServer(null);
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await Promise.all([Conversation.deleteMany({}), Message.deleteMany({}), Notification.deleteMany({})]);
  resetChatFloods();
});
afterEach(async () => {
  for (const s of open.splice(0)) s.disconnect();
  await wait(200);
  forgetPresence();
});

// ---------- Helpers ----------

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const api = (method: 'get' | 'post' | 'patch', path: string, who: Who) => request(app)[method](`/api/v1/chat${path}`).set('Authorization', `Bearer ${tokens[who]}`);

const start = async (who: Who = 'rahim', seller: Who = 'gadget', productId?: string) => {
  const res = await api('post', '/conversations', who).send({ sellerId: ids[seller], ...(productId && { productId }) });
  assert.ok([200, 201].includes(res.status), JSON.stringify(res.body));
  return res.body.conversation as { id: string; unread: number; status: string; with: { id: string; name: string } };
};

const send = async (conversationId: string, who: Who, content: string, extra: Record<string, unknown> = {}) => {
  const res = await api('post', `/conversations/${conversationId}/messages`, who).send({ content, ...extra });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.message as ChatMessage;
};

const connected = (who: Who) =>
  new Promise<Socket>((resolve, reject) => {
    const s = connectClient(url, { auth: { token: tokens[who] }, transports: ['websocket'], reconnection: false, forceNew: true });
    open.push(s);
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });

const collect = <T>(s: Socket, event: string) => {
  const got: T[] = [];
  s.on(event, (payload: T, ack?: (v: boolean) => void) => {
    got.push(payload);
    if (typeof ack === 'function') ack(true);
  });
  return got;
};

const emit = <T>(s: Socket, event: string, payload: unknown) => new Promise<T>((resolve) => s.emit(event, payload, resolve));

const until = async (check: () => unknown, ms = 2000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(20)) if (await check()) return;
  assert.fail('waited in vain');
};

// ---------- Starting ----------

describe('starting a conversation', () => {
  it('a customer opens one with a seller, and the same one every time after', async () => {
    const first = await api('post', '/conversations', 'rahim').send({ sellerId: ids.gadget });
    assert.equal(first.status, 201);
    assert.equal(first.body.created, true);
    assert.equal(first.body.conversation.with.name, 'Gadget House');
    assert.equal(first.body.conversation.role, 'customer');
    const again = await api('post', '/conversations', 'rahim').send({ sellerId: ids.gadget, productId: products.phone });
    assert.equal(again.status, 200);
    assert.equal(again.body.created, false);
    assert.equal(again.body.conversation.id, first.body.conversation.id);
    assert.equal(again.body.conversation.product.title, 'Galaxy Phone');
  });

  it('the shop can be given by its store address or by one of its products', async () => {
    const byStore = await api('post', '/conversations', 'rahim').send({ store: 'Gadget-House' });
    assert.equal(byStore.status, 201, JSON.stringify(byStore.body));
    assert.equal(byStore.body.conversation.with.storeSlug, 'gadget-house');
    const byProduct = await api('post', '/conversations', 'rahim').send({ productId: products.phone });
    assert.equal(byProduct.body.conversation.id, byStore.body.conversation.id);
    assert.equal(byProduct.body.conversation.product.title, 'Galaxy Phone');
    assert.equal((await api('post', '/conversations', 'rahim').send({ store: 'no-such-shop' })).status, 404);
    assert.equal((await api('post', '/conversations', 'rahim').send({})).status, 400);
    const own = await Product.create({ title: 'House brand', brand: 'ShopSphere', category: 'phones', price: 10, stock: 1, image: 'https://example.com/p.jpg' });
    const refused = await api('post', '/conversations', 'rahim').send({ productId: String(own._id) });
    assert.equal(refused.status, 400);
    assert.match(refused.body.message, /sold by ShopSphere/);
  });

  it('is one conversation also when opened many times at the same moment', async () => {
    const all = await Promise.all(Array.from({ length: 6 }, () => api('post', '/conversations', 'karim').send({ sellerId: ids.books })));
    assert.deepEqual([...new Set(all.map((r) => r.body.conversation.id))].length, 1);
    assert.equal(await Conversation.countDocuments({ customer: ids.karim, seller: ids.books }), 1);
    assert.equal(all.filter((r) => r.body.created).length, 1);
  });

  it('only with an approved shop, only by a customer, and only about the shop’s own products', async () => {
    assert.equal((await api('post', '/conversations', 'rahim').send({ sellerId: ids.pending })).status, 404);
    assert.equal((await api('post', '/conversations', 'rahim').send({ sellerId: ids.karim })).status, 404);
    assert.equal((await api('post', '/conversations', 'gadget').send({ sellerId: ids.books })).status, 403);
    const wrong = await api('post', '/conversations', 'rahim').send({ sellerId: ids.gadget, productId: products.book });
    assert.equal(wrong.status, 400);
    assert.match(wrong.body.message, /isn’t sold by this shop/);
  });

  it('never takes who is asking from the request', async () => {
    const res = await api('post', '/conversations', 'rahim').send({ sellerId: ids.gadget, customerId: ids.karim });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'VALIDATION_ERROR');
    const bad = await api('post', '/conversations', 'rahim').send({ sellerId: 'not-an-id' });
    assert.equal(bad.status, 400);
    assert.equal((await request(app).post('/api/v1/chat/conversations').send({ sellerId: ids.gadget })).status, 401);
  });
});

// ---------- Messages ----------

describe('messages', () => {
  it('are saved, shown in the list, and counted as unread for the receiver', async () => {
    const { id } = await start();
    const message = await send(id, 'rahim', 'Is this phone available in blue?', { productId: products.phone });
    assert.equal(message.status, 'sent');
    assert.equal(message.senderId, ids.rahim);
    assert.equal(message.receiverId, ids.gadget);
    assert.equal(message.product?.title, 'Galaxy Phone');
    assert.equal(await Message.countDocuments({ conversation: id }), 1);

    const list = (await api('get', '/conversations', 'gadget')).body;
    assert.equal(list.total, 1);
    const [conversation] = list.conversations;
    assert.equal(conversation.with.name, 'Rahim Ahmed');
    assert.equal(conversation.unread, 1);
    assert.equal(conversation.lastMessage.preview, 'Is this phone available in blue?');
    assert.equal(conversation.lastMessage.mine, false);
    assert.deepEqual((await api('get', '/unread-count', 'gadget')).body.unread, { messages: 1, conversations: 1 });
    assert.deepEqual((await api('get', '/unread-count', 'rahim')).body.unread, { messages: 0, conversations: 0 });
  });

  it('keeps text as text: line breaks stay, control characters and HTML tags go, nothing empty or too long', async () => {
    const { id } = await start();
    const message = await send(id, 'rahim', '  <b>Hello</b>\r\nsecond\u0007line, price < 500  ');
    assert.equal(message.content, 'Hello\nsecond line, price < 500');
    for (const content of ['', '   \n  ', 'x'.repeat(2001), '<script>alert(1)</script>']) {
      const res = await api('post', `/conversations/${id}/messages`, 'rahim').send({ content });
      assert.equal(res.status, 400, content.slice(0, 10));
    }
    const forged = await api('post', `/conversations/${id}/messages`, 'rahim').send({ content: 'hi', senderId: ids.gadget });
    assert.equal(forged.status, 400);
  });

  it('only the two participants can read or write', async () => {
    const { id } = await start();
    await send(id, 'rahim', 'Hello');
    for (const who of ['karim', 'books'] as Who[]) {
      assert.equal((await api('get', `/conversations/${id}`, who)).status, 404);
      assert.equal((await api('get', `/conversations/${id}/messages`, who)).status, 404);
      assert.equal((await api('post', `/conversations/${id}/messages`, who).send({ content: 'Me too' })).status, 404);
      assert.equal((await api('patch', `/conversations/${id}/read`, who)).status, 404);
      assert.equal((await api('get', '/conversations', who)).body.total, 0);
    }
    assert.equal((await api('get', `/conversations/${id}/messages`, 'gadget')).status, 200);
  });

  it('come 20 at a time, newest page first, then older ones', async () => {
    const { id } = await start();
    for (let i = 1; i <= 45; i++) await Message.create({ conversation: id, sender: ids.rahim, receiver: ids.gadget, content: `Message ${i}` });
    const first = (await api('get', `/conversations/${id}/messages`, 'rahim')).body;
    assert.equal(first.messages.length, 20);
    assert.equal(first.hasMore, true);
    assert.equal(first.messages[0].content, 'Message 26');
    assert.equal(first.messages.at(-1).content, 'Message 45');
    const second = (await api('get', `/conversations/${id}/messages?before=${first.messages[0].id}`, 'rahim')).body;
    assert.deepEqual([second.messages[0].content, second.messages.at(-1).content, second.hasMore], ['Message 6', 'Message 25', true]);
    const last = (await api('get', `/conversations/${id}/messages?before=${second.messages[0].id}`, 'rahim')).body;
    assert.deepEqual([last.messages.length, last.hasMore], [5, false]);
  });

  it('a message sent again with the same clientId is saved once', async () => {
    const { id } = await start();
    const first = await send(id, 'rahim', 'Only once', { clientId: 'tab1-abc' });
    const again = await api('post', `/conversations/${id}/messages`, 'rahim').send({ content: 'Only once', clientId: 'tab1-abc' });
    assert.equal(again.status, 200);
    assert.equal(again.body.message.id, first.id);
    assert.equal(again.body.message.clientId, 'tab1-abc');
    assert.equal(await Message.countDocuments({ conversation: id }), 1);
    assert.equal((await Conversation.findById(id).lean())?.unreadCounts.seller, 1);
  });

  it('too many messages in a minute are refused', async () => {
    process.env.CHAT_MESSAGE_RATE_LIMIT = '5';
    try {
      const { id } = await start();
      for (let i = 0; i < 5; i++) await send(id, 'rahim', `Spam ${i}`);
      const res = await api('post', `/conversations/${id}/messages`, 'rahim').send({ content: 'One more' });
      assert.equal(res.status, 429);
      assert.equal(res.body.code, 'RATE_LIMITED');
      assert.ok(res.body.retryAfter > 0);
      // Only that account: the seller can still answer.
      await send(id, 'gadget', 'Please slow down');
    } finally {
      process.env.CHAT_MESSAGE_RATE_LIMIT = '1000';
    }
  });
});

// ---------- Read, search, close ----------

describe('reading, finding and closing', () => {
  it('reading a conversation marks its messages read and tells the sender', async () => {
    const { id } = await start();
    const sender = await connected('rahim');
    const reads = collect<MessageStatusEvent>(sender, 'message:read');
    const a = await send(id, 'rahim', 'One');
    const b = await send(id, 'rahim', 'Two');
    const res = await api('patch', `/conversations/${id}/read`, 'gadget');
    assert.equal(res.status, 200);
    assert.equal(res.body.read, 2);
    assert.deepEqual(res.body.unread, { messages: 0, conversations: 0 });
    const stored = await Message.find({ conversation: id }).lean();
    assert.ok(stored.every((m) => m.status === 'read' && m.readAt && m.deliveredAt));
    await until(() => reads.length === 1);
    assert.deepEqual(reads[0].messageIds.sort(), [a.id, b.id].sort());
    assert.equal(reads[0].status, 'read');
    // Again: nothing more to read.
    assert.equal((await api('patch', `/conversations/${id}/read`, 'gadget')).body.read, 0);
  });

  it('sellers find conversations by customer name, and the unread ones', async () => {
    const one = await start('rahim');
    const two = await start('karim');
    await send(two.id, 'karim', 'Hi there');
    await api('patch', `/conversations/${two.id}/read`, 'gadget').expect(200);
    await send(one.id, 'rahim', 'Hello');
    const byName = (await api('get', '/conversations?search=karim', 'gadget')).body;
    assert.deepEqual(byName.conversations.map((c: { with: { name: string } }) => c.with.name), ['Karim Uddin']);
    const unread = (await api('get', '/conversations?filter=unread', 'gadget')).body;
    assert.deepEqual(unread.conversations.map((c: { with: { name: string } }) => c.with.name), ['Rahim Ahmed']);
    const byShop = (await api('get', '/conversations?search=gadget', 'rahim')).body;
    assert.equal(byShop.total, 1);
    assert.equal((await api('get', '/conversations?search=.*', 'rahim')).body.total, 0);
  });

  it('a seller sees how many orders the customer placed with the shop', async () => {
    const { id } = await start();
    const detail = (await api('get', `/conversations/${id}`, 'gadget')).body.conversation;
    assert.equal(detail.customer.ordersWithShop, 0);
    assert.ok(detail.customer.memberSince);
    assert.equal((await api('get', `/conversations/${id}`, 'rahim')).body.conversation.customer, null);
    // A shop only lists conversations in which the customer wrote something.
    assert.equal((await api('get', '/conversations', 'gadget')).body.total, 0);
    await send(id, 'rahim', 'Hi');
    assert.equal((await api('get', '/conversations', 'gadget')).body.total, 1);
  });

  it('a closed conversation takes no messages until the customer opens it again', async () => {
    const { id } = await start();
    const closed = await api('patch', `/conversations/${id}/close`, 'gadget');
    assert.equal(closed.status, 200);
    assert.equal(closed.body.conversation.status, 'closed');
    const refused = await api('post', `/conversations/${id}/messages`, 'rahim').send({ content: 'Hello?' });
    assert.equal(refused.status, 409);
    const system = await Message.findOne({ conversation: id, type: 'system' }).lean();
    assert.equal(system?.content, 'Gadget House closed the conversation.');
    const reopened = await start();
    assert.equal(reopened.id, id);
    assert.equal(reopened.status, 'active');
    await send(id, 'rahim', 'Hello again');
    // System lines are never unread.
    assert.equal((await api('get', '/unread-count', 'gadget')).body.unread.messages, 1);
  });
});

// ---------- Live ----------

describe('live connection', () => {
  it('message:send saves first, answers the sender, and reaches every tab of both sides', async () => {
    const { id } = await start();
    const [tab1, tab2, seller, stranger] = await Promise.all([connected('rahim'), connected('rahim'), connected('gadget'), connected('karim')]);
    const sentOther = collect<MessageNewEvent>(tab2, 'message:sent');
    const arrived = collect<MessageNewEvent>(seller, 'message:new');
    const strangerGot = collect<MessageNewEvent>(stranger, 'message:new');
    const counts = collect<{ messages: number }>(seller, 'unread:count');

    const ack = await emit<{ ok: boolean; message: ChatMessage }>(tab1, 'message:send', { conversationId: id, content: 'Live hello', clientId: 'c-1' });
    assert.equal(ack.ok, true);
    assert.equal(ack.message.clientId, 'c-1');
    assert.ok(await Message.exists({ _id: ack.message.id }));
    await until(() => arrived.length === 1 && sentOther.length === 1);
    assert.equal(arrived[0].message.content, 'Live hello');
    assert.equal(arrived[0].message.clientId, null);
    assert.equal(arrived[0].conversation.unread, 1);
    assert.equal(sentOther[0].message.id, ack.message.id);
    await until(() => counts.some((c) => c.messages === 1));
    await wait(50);
    assert.equal(strangerGot.length, 0);
  });

  it('a message is delivered when the receiver’s app acknowledges it, not before', async () => {
    const { id } = await start();
    const customer = await connected('rahim');
    const delivered = collect<MessageStatusEvent>(customer, 'message:delivered');

    // The seller is away: it stays "sent".
    const away = await emit<{ ok: boolean; message: ChatMessage }>(customer, 'message:send', { conversationId: id, content: 'Anyone there?' });
    await wait(150);
    assert.equal((await Message.findById(away.message.id).lean())?.status, 'sent');
    assert.equal(delivered.length, 0);

    // The seller's app connects and acknowledges the count: what waited is delivered.
    const seller = await connected('gadget');
    collect(seller, 'unread:count');
    await until(async () => (await Message.findById(away.message.id).lean())?.status === 'delivered');
    await until(() => delivered.length === 1);
    assert.deepEqual(delivered[0].messageIds, [away.message.id]);

    // Online: message:new is acknowledged at once.
    collect(seller, 'message:new');
    const now = await emit<{ ok: boolean; message: ChatMessage }>(customer, 'message:send', { conversationId: id, content: 'Great' });
    await until(() => delivered.length === 2);
    assert.deepEqual(delivered[1].messageIds, [now.message.id]);
  });

  it('only a participant can join a conversation; payloads are checked', async () => {
    const { id } = await start();
    const stranger = await connected('karim');
    const refused = await emit<{ ok: boolean; code: string }>(stranger, 'chat:join', { conversationId: id });
    assert.deepEqual([refused.ok, refused.code], [false, 'NOT_FOUND']);
    const forged = await emit<{ ok: boolean; code: string }>(stranger, 'message:send', { conversationId: id, content: 'sneaky' });
    assert.equal(forged.ok, false);
    assert.equal(await Message.countDocuments({ conversation: id }), 0);
    const junk = await emit<{ ok: boolean; code: string }>(stranger, 'chat:join', { conversationId: { $ne: null } });
    assert.equal(junk.ok, false);
    const empty = await emit<{ ok: boolean; code: string }>(await connected('rahim'), 'message:send', { conversationId: id, content: '   ' });
    assert.deepEqual([empty.ok, empty.code], [false, 'VALIDATION_ERROR']);
    const joined = await emit<{ ok: boolean; conversation: { id: string } }>(await connected('gadget'), 'chat:join', { conversationId: id });
    assert.equal(joined.ok, true);
    assert.equal(joined.conversation.id, id);
  });

  it('typing reaches the other side only, is not saved, and stops by itself', async () => {
    const { id } = await start();
    const [customer, seller, stranger] = await Promise.all([connected('rahim'), connected('gadget'), connected('karim')]);
    const seen = collect<TypingEvent>(seller, 'typing:update');
    const strangerSeen = collect<TypingEvent>(stranger, 'typing:update');

    // Not joined yet: nothing is passed on.
    customer.emit('typing:start', { conversationId: id });
    await wait(80);
    assert.equal(seen.length, 0);

    await emit(customer, 'chat:join', { conversationId: id });
    for (let i = 0; i < 5; i++) customer.emit('typing:start', { conversationId: id });
    await until(() => seen.length === 1);
    await wait(80);
    assert.equal(seen.length, 1, 'passed on once, not once per key');
    assert.deepEqual(seen[0], { conversationId: id, userId: ids.rahim, typing: true });
    customer.emit('typing:stop', { conversationId: id });
    await until(() => seen.length === 2);
    assert.equal(seen[1].typing, false);
    assert.equal(strangerSeen.length, 0);
    assert.equal(await Message.countDocuments({}), 0);
    stranger.emit('typing:start', { conversationId: id });
    await wait(80);
    assert.equal(seen.length, 2);
  });

  it('presence: online with the first tab, offline a moment after the last one', async () => {
    const { id } = await start();
    await send(id, 'rahim', 'Hello');
    const seller = await connected('gadget');
    const online = collect<PresenceEvent>(seller, 'user:online');
    const offline = collect<PresenceEvent>(seller, 'user:offline');
    const tab1 = await connected('rahim');
    await until(() => online.length === 1);
    assert.equal(online[0].userId, ids.rahim);
    const tab2 = await connected('rahim');
    await wait(80);
    assert.equal(online.length, 1, 'a second tab is not news');
    tab1.disconnect();
    await wait(300);
    assert.equal(offline.length, 0, 'still there in another tab');
    tab2.disconnect();
    await until(() => offline.length === 1);
    assert.ok(offline[0].lastSeenAt);
    const list = (await api('get', '/conversations', 'gadget')).body.conversations[0];
    assert.equal(list.with.online, false);
    assert.ok(list.with.lastSeenAt);
    // Strangers aren't told.
    assert.equal((await User.findById(ids.rahim).lean())?.lastSeenAt instanceof Date, true);
  });

  it('the bell gets one notification for unread messages, and it is read with the conversation', async () => {
    const { id } = await start();
    await send(id, 'rahim', 'First question');
    await send(id, 'rahim', 'Second question');
    await until(async () => (await Notification.countDocuments({ user: ids.gadget })) === 1);
    await wait(100);
    const [notice] = await Notification.find({ user: ids.gadget }).lean();
    assert.equal(notice.type, 'new_message');
    assert.equal(notice.title, 'New message from Rahim Ahmed');
    assert.equal(notice.link, `/seller/messages/${id}`);
    assert.equal(await Notification.countDocuments({ user: ids.gadget }), 1);

    await api('patch', `/conversations/${id}/read`, 'gadget').expect(200);
    assert.ok((await Notification.findById(notice._id).lean())?.readAt);

    // Looking at the conversation: no notification at all.
    const seller = await connected('gadget');
    await emit(seller, 'chat:join', { conversationId: id });
    await send(id, 'rahim', 'Third question');
    await wait(150);
    assert.equal(await Notification.countDocuments({ user: ids.gadget }), 1);
    const reply = await send(id, 'gadget', 'Hi!');
    await until(async () => (await Notification.countDocuments({ user: ids.rahim })) === 1);
    assert.equal((await Notification.findOne({ user: ids.rahim }).lean())?.link, `/account/messages/${id}`);
    assert.ok(reply);
  });
});
