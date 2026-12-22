import type {
  ChatCustomerInfo,
  ChatMessage,
  ChatPerson,
  ChatProduct,
  ChatRole,
  ChatUnreadCount,
  Conversation as ConversationView,
  ConversationDetail,
  MessageStatusEvent,
  ApiErrorCode,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import Conversation from '../models/Conversation.ts';
import Message from '../models/Message.ts';
import Order from '../models/Order.ts';
import Product from '../models/Product.js';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import type { ConversationFilters } from '../validators/chatValidator.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { messageNotice } from '../views/notifications/index.ts';
import { tell } from './noticeDelivery.ts';
import { readNotificationsAbout } from './notifications.ts';
import { escapeRegex } from './productListing.ts';
import { isViewing, pushToUser, realtimeServer, tabsOf, userRoom } from './realtime.ts';

// Customers and sellers chatting (/api/v1/chat and sockets/chatSocket.ts, docs/CHAT.md).
//
// - One conversation per customer and seller. Only a customer starts one, with an approved seller.
// - Only its two participants can read or write in a conversation. Who is asking always comes from the access
//   token; a conversation someone isn't in is "not found", so its existence isn't given away.
// - A message is saved before anyone is told. Then: message:sent to the sender's tabs, message:new to the
//   receiver's tabs. It is "delivered" only when one of the receiver's apps acknowledges it (or loads it), and
//   "read" when the receiver opens the conversation.
// - The bell gets one notification for the first message the receiver hasn't read, not one per message.

type Id = mongoose.Types.ObjectId;

interface ConversationDoc {
  _id: Id;
  customer: Id;
  seller: Id;
  product?: Id | null;
  lastMessage?: Id | null;
  lastMessageAt?: Date | null;
  lastMessagePreview?: string;
  lastSender?: Id | null;
  unreadCounts: { customer: number; seller: number };
  status: 'active' | 'closed';
  closedAt?: Date | null;
  createdAt: Date;
}

interface MessageDoc {
  _id: Id;
  conversation: Id;
  sender: Id;
  receiver: Id;
  content: string;
  type: 'text' | 'image' | 'system';
  attachments?: { url: string; name: string; type: string }[];
  product?: Id | null;
  status: 'sent' | 'delivered' | 'read';
  deliveredAt?: Date | null;
  readAt?: Date | null;
  clientId?: string;
  createdAt: Date;
}

interface PersonDoc {
  _id: Id;
  name: string;
  avatar?: string;
  role: string;
  isActive?: boolean;
  lastSeenAt?: Date | null;
  createdAt: Date;
  seller?: { shopName?: string; slug?: string; status?: string; logo?: { secure_url?: string } };
}

interface ProductDoc {
  _id: Id;
  title: string;
  image?: string;
  price: number;
  seller?: Id;
  isActive?: boolean;
  status?: string;
}

/** Answered as `status` with `code`: the controller as an error reply, the live connection as a failed ack. */
export class ChatError extends Error {
  status: number;
  code: ApiErrorCode;
  retryAfter?: number;
  constructor(status: number, code: ApiErrorCode, message: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

const notFound = () => new ChatError(404, 'NOT_FOUND', 'Conversation not found');

const oid = (id: unknown) => new mongoose.Types.ObjectId(String(id));
const PREVIEW_LENGTH = 140;
const preview = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > PREVIEW_LENGTH ? `${line.slice(0, PREVIEW_LENGTH - 1).trimEnd()}…` : line;
};

/** The realtime events of the chat (payloads: ChatServerEvents in the shared contract). */
export const CHAT_EVENTS = {
  messageNew: 'message:new',
  messageSent: 'message:sent',
  messageDelivered: 'message:delivered',
  messageRead: 'message:read',
  typing: 'typing:update',
  online: 'user:online',
  offline: 'user:offline',
  conversationUpdated: 'conversation:updated',
  unreadCount: 'unread:count',
} as const;

// ---------- Too many messages ----------
// Per account, over the REST API and the live connection together. In memory: one server.

const floods = new Map<string, number[]>();
const FLOOD_WINDOW_MS = 60_000;
const floodLimit = () => {
  const n = Number(process.env.CHAT_MESSAGE_RATE_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : 30;
};

/** Throws when the account sent too many messages in the last minute. */
const checkFlood = (userId: string) => {
  const now = Date.now();
  const recent = (floods.get(userId) ?? []).filter((t) => now - t < FLOOD_WINDOW_MS);
  if (recent.length >= floodLimit()) {
    floods.set(userId, recent);
    const retryAfter = Math.max(1, Math.ceil((recent[0] + FLOOD_WINDOW_MS - now) / 1000));
    throw new ChatError(429, 'RATE_LIMITED', 'You’re sending messages too fast. Please wait a moment.', retryAfter);
  }
  recent.push(now);
  floods.set(userId, recent);
  // Forget the accounts that went quiet, now and then.
  if (floods.size > 5000) for (const [id, times] of floods) if (!times.some((t) => now - t < FLOOD_WINDOW_MS)) floods.delete(id);
};

/** Tests start from nothing. */
export const resetChatFloods = () => floods.clear();

// ---------- Views ----------

const PERSON_FIELDS = 'name avatar role isActive lastSeenAt createdAt seller.shopName seller.slug seller.status seller.logo';
const PRODUCT_FIELDS = 'title image price seller isActive status';

const roleIn = (conversation: Pick<ConversationDoc, 'customer' | 'seller'>, userId: string): ChatRole | null =>
  String(conversation.customer) === userId ? 'customer' : String(conversation.seller) === userId ? 'seller' : null;

const otherSide = (role: ChatRole): ChatRole => (role === 'customer' ? 'seller' : 'customer');

const personView = (person: PersonDoc | undefined, role: ChatRole, id: Id): BeforeJson<ChatPerson> => {
  const online = tabsOf(String(id)) > 0;
  const shop = role === 'seller' ? person?.seller : undefined;
  return {
    id: String(id),
    name: (shop?.shopName || person?.name || (role === 'seller' ? 'Seller' : 'Customer')).trim(),
    avatar: (shop ? shop.logo?.secure_url : person?.avatar) || '',
    role,
    storeSlug: shop?.slug || null,
    online,
    lastSeenAt: online ? null : (person?.lastSeenAt ?? null),
  };
};

const productView = (product: ProductDoc | undefined): BeforeJson<ChatProduct> | null =>
  product
    ? {
        id: String(product._id),
        title: product.title,
        image: product.image || '',
        price: product.price,
        available: product.isActive !== false && !['draft', 'archived'].includes(product.status ?? ''),
      }
    : null;

const byId = async <T extends { _id: Id }>(model: mongoose.Model<unknown>, ids: (Id | null | undefined)[], fields: string) => {
  const wanted = [...new Set(ids.filter(Boolean).map(String))];
  if (!wanted.length) return new Map<string, T>();
  const docs = (await model.find({ _id: { $in: wanted } }).select(fields).lean()) as unknown as T[];
  return new Map(docs.map((d) => [String(d._id), d]));
};

const People = User as unknown as mongoose.Model<unknown>;
const Products = Product as unknown as mongoose.Model<unknown>;
const Messages = Message as unknown as mongoose.Model<unknown>;

/** Conversations as `viewerId` sees them, in the same order. */
const conversationViews = async (docs: ConversationDoc[], viewerId: string): Promise<BeforeJson<ConversationView>[]> => {
  const roles = docs.map((c) => roleIn(c, viewerId) ?? 'customer');
  const [people, products, last] = await Promise.all([
    byId<PersonDoc>(People, docs.map((c, i) => (roles[i] === 'customer' ? c.seller : c.customer)), PERSON_FIELDS),
    byId<ProductDoc>(Products, docs.map((c) => c.product), PRODUCT_FIELDS),
    byId<MessageDoc>(Messages, docs.map((c) => c.lastMessage), 'sender status type createdAt'),
  ]);
  return docs.map((c, i) => {
    const role = roles[i];
    const otherId = role === 'customer' ? c.seller : c.customer;
    const message = c.lastMessage ? last.get(String(c.lastMessage)) : undefined;
    return {
      id: String(c._id),
      status: c.status,
      role,
      with: personView(people.get(String(otherId)), otherSide(role), otherId),
      product: productView(c.product ? products.get(String(c.product)) : undefined),
      lastMessage:
        message && c.lastMessageAt
          ? {
              preview: c.lastMessagePreview ?? '',
              at: c.lastMessageAt,
              mine: String(message.sender) === viewerId,
              status: message.status,
              type: message.type,
            }
          : null,
      unread: c.unreadCounts?.[role] ?? 0,
      closedAt: c.closedAt ?? null,
      createdAt: c.createdAt,
    };
  });
};

const conversationView = async (doc: ConversationDoc, viewerId: string) => (await conversationViews([doc], viewerId))[0];

/** A seller also sees who the customer is to their shop. */
const detailView = async (doc: ConversationDoc, viewerId: string): Promise<BeforeJson<ConversationDetail>> => {
  const view = await conversationView(doc, viewerId);
  let customer: BeforeJson<ChatCustomerInfo> | null = null;
  if (view.role === 'seller') {
    const [person, ordersWithShop] = await Promise.all([
      User.findById(doc.customer).select('createdAt').lean() as Promise<{ createdAt: Date } | null>,
      Order.countDocuments({ user: doc.customer, 'items.seller': doc.seller }),
    ]);
    customer = { memberSince: person?.createdAt ?? doc.createdAt, ordersWithShop };
  }
  return { ...view, customer };
};

export const messageViews = async (docs: MessageDoc[], viewerId?: string): Promise<BeforeJson<ChatMessage>[]> => {
  const products = await byId<ProductDoc>(Products, docs.map((m) => m.product), PRODUCT_FIELDS);
  return docs.map((m) => ({
    id: String(m._id),
    conversationId: String(m.conversation),
    senderId: String(m.sender),
    receiverId: String(m.receiver),
    content: m.content,
    type: m.type,
    attachments: (m.attachments ?? []).map(({ url, name, type }) => ({ url, name, type })),
    product: productView(m.product ? products.get(String(m.product)) : undefined),
    status: m.status,
    deliveredAt: m.deliveredAt ?? null,
    readAt: m.readAt ?? null,
    // Only the sender's apps need it.
    clientId: viewerId && String(m.sender) === viewerId ? (m.clientId ?? null) : null,
    createdAt: m.createdAt,
  }));
};

// ---------- Finding ----------

/** The conversation, if `userId` is in it. Anyone else gets "not found". */
const conversationOf = async (userId: string, id: string) => {
  const doc = (await Conversation.findOne({ _id: oid(id), participants: oid(userId) }).lean()) as ConversationDoc | null;
  if (!doc) throw notFound();
  return { doc, role: roleIn(doc, userId) as ChatRole };
};

/** Only conversation ids its participants may open (chat:join). */
export const canOpen = async (userId: string, id: string) => {
  if (!mongoose.isValidObjectId(id)) return false;
  return Boolean(await Conversation.exists({ _id: oid(id), participants: oid(userId) }));
};

export const getConversation = async (userId: string, id: string) => {
  const { doc } = await conversationOf(userId, id);
  return detailView(doc, userId);
};

export const listConversations = async (userId: string, { search, filter, page, limit }: ConversationFilters) => {
  const me = oid(userId);
  const account = (await User.findById(me).select('role').lean()) as { role: string } | null;
  // A seller sees the conversations of their shop; everyone else the ones they started.
  const side: ChatRole = account?.role === 'seller' ? 'seller' : 'customer';
  const query: Record<string, unknown> = { [side]: me };
  // A shop sees a conversation once the customer wrote something.
  if (side === 'seller') query.lastMessageAt = { $ne: null };
  if (filter === 'unread') query[`unreadCounts.${side}`] = { $gt: 0 };
  if (search) {
    const words = new RegExp(escapeRegex(search), 'i');
    const others = await User.find(side === 'customer' ? { 'seller.shopName': words } : { name: words })
      .select('_id')
      .limit(500)
      .lean();
    query[otherSide(side)] = { $in: others.map((u) => u._id) };
  }
  const [docs, total] = await Promise.all([
    Conversation.find(query)
      .sort({ lastMessageAt: -1, _id: -1 })
      .skip(skipFor({ page, limit }))
      .limit(limit)
      .lean() as unknown as Promise<ConversationDoc[]>,
    Conversation.countDocuments(query),
  ]);
  // The app has the list now: messages it shows as waiting have reached it.
  await deliverPending(userId);
  return {
    conversations: await conversationViews(docs, userId),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
  };
};

// ---------- Starting ----------

const productOfSeller = async (productId: string | undefined, sellerId: Id) => {
  if (!productId) return null;
  const product = (await Product.findOne({ _id: oid(productId), seller: sellerId }).select('_id').lean()) as { _id: Id } | null;
  if (!product) throw new ChatError(400, 'BAD_REQUEST', 'This product isn’t sold by this shop.');
  return product._id;
};

/** Which seller: from the id, the store's address or the product, whichever was given. */
const sellerToMessage = async ({ sellerId, store, productId }: { sellerId?: string; store?: string; productId?: string }) => {
  if (sellerId) return sellerId;
  if (store) {
    const found = (await User.findOne({ role: 'seller', $or: [{ 'seller.slug': store }, { 'seller.previousSlugs': store }] }).select('_id').lean()) as {
      _id: Id;
    } | null;
    return found ? String(found._id) : null;
  }
  const product = (await Product.findById(oid(productId)).select('seller').lean()) as { seller?: Id } | null;
  // ShopSphere's own products have no seller to ask.
  if (product && !product.seller) throw new ChatError(400, 'BAD_REQUEST', 'This product is sold by ShopSphere. Please contact our support team.');
  return product?.seller ? String(product.seller) : null;
};

/** A customer opens the conversation with a seller: the one there is, or a new one. */
export const startConversation = async (userId: string, input: { sellerId?: string; store?: string; productId?: string }) => {
  const customer = (await User.findById(oid(userId)).select('role isActive').lean()) as PersonDoc | null;
  if (!customer || customer.role !== 'customer') {
    throw new ChatError(403, 'FORBIDDEN', 'Only customer accounts can message sellers.');
  }
  const { productId } = input;
  const sellerId = await sellerToMessage(input);
  if (sellerId === userId) throw new ChatError(400, 'BAD_REQUEST', 'You can’t message yourself.');
  const seller = sellerId
    ? ((await User.findOne({ _id: oid(sellerId), role: 'seller' }).select(PERSON_FIELDS).lean()) as PersonDoc | null)
    : null;
  if (!seller || seller.isActive === false || seller.seller?.status !== 'approved') {
    throw new ChatError(404, 'NOT_FOUND', 'This shop can’t receive messages at the moment.');
  }
  const product = await productOfSeller(productId, seller._id);
  const pair = { customer: oid(userId), seller: seller._id };

  let created = false;
  let doc = (await Conversation.findOne(pair).lean()) as ConversationDoc | null;
  if (!doc) {
    try {
      doc = (await Conversation.create({ ...pair, participants: [pair.customer, pair.seller], ...(product && { product }) })).toObject() as unknown as ConversationDoc;
      created = true;
    } catch (err) {
      // Opened at the same moment in another tab: the unique index kept it to one.
      if ((err as { code?: number }).code !== 11000) throw err;
      doc = (await Conversation.findOne(pair).lean()) as ConversationDoc | null;
      if (!doc) throw err;
    }
  }
  if (!created && (product || doc.status === 'closed')) {
    const reopened = doc.status === 'closed';
    doc = (await Conversation.findByIdAndUpdate(
      doc._id,
      { $set: { ...(product && { product }), ...(reopened && { status: 'active', closedAt: null, closedBy: null }) } },
      { returnDocument: 'after' },
    ).lean()) as unknown as ConversationDoc;
    if (reopened) await systemMessage(doc, pair.customer, 'The conversation was opened again.');
  }
  return { conversation: await detailView(doc, userId), created };
};

// ---------- Messages ----------

export const listMessages = async (userId: string, id: string, { before, limit }: { before?: string; limit: number }) => {
  const { doc } = await conversationOf(userId, id);
  const docs = (await Message.find({ conversation: doc._id, ...(before && { _id: { $lt: oid(before) } }) })
    .sort({ _id: -1 })
    .limit(limit + 1)
    .lean()) as unknown as MessageDoc[];
  const hasMore = docs.length > limit;
  const page = docs.slice(0, limit).reverse();
  // Loaded by the receiver's app: delivered.
  const waiting = page.filter((m) => String(m.receiver) === userId && m.status === 'sent').map((m) => m._id);
  if (waiting.length) {
    const at = new Date();
    await markDelivered(userId, waiting, at);
    for (const m of page) if (waiting.includes(m._id)) Object.assign(m, { status: 'delivered', deliveredAt: at });
  }
  return { messages: await messageViews(page, userId), hasMore };
};

/** A line in the conversation that nobody wrote, e.g. that it was closed. Doesn't count as unread. */
const systemMessage = async (conversation: ConversationDoc, by: Id, content: string) => {
  const receiver = String(by) === String(conversation.customer) ? conversation.seller : conversation.customer;
  const message = (await Message.create({ conversation: conversation._id, sender: by, receiver, content, type: 'system', status: 'read' })).toObject() as unknown as MessageDoc;
  const [view] = await messageViews([message]);
  const now = (await Conversation.findById(conversation._id).lean()) as ConversationDoc | null;
  if (now) {
    for (const userId of [now.customer, now.seller]) {
      pushToUser(String(userId), CHAT_EVENTS.messageSent, { message: view, conversation: await conversationView(now, String(userId)) });
    }
  }
  return message;
};

export interface SendInput {
  content: string;
  clientId?: string;
  productId?: string;
}

/** Saves a message from `userId`, then tells both sides. */
export const sendMessage = async (
  userId: string,
  id: string,
  { content, clientId, productId }: SendInput,
): Promise<{ message: BeforeJson<ChatMessage>; conversation: BeforeJson<ConversationView>; repeated: boolean }> => {
  const { doc, role } = await conversationOf(userId, id);
  const me = oid(userId);

  // Sent before, and the answer got lost: the same message, not a second one.
  if (clientId) {
    const again = (await Message.findOne({ sender: me, clientId }).lean()) as MessageDoc | null;
    if (again) {
      if (String(again.conversation) !== String(doc._id)) throw new ChatError(409, 'CONFLICT', 'This message id was used already.');
      return { message: (await messageViews([again], userId))[0], conversation: await conversationView(doc, userId), repeated: true };
    }
  }
  if (doc.status === 'closed') throw new ChatError(409, 'CONFLICT', 'This conversation is closed.');
  checkFlood(userId);

  const receiverId = role === 'customer' ? doc.seller : doc.customer;
  const receiver = (await User.findById(receiverId).select('isActive').lean()) as { isActive?: boolean } | null;
  if (!receiver || receiver.isActive === false) throw new ChatError(409, 'CONFLICT', 'This account can’t receive messages any more.');
  // Only the customer asks about a product, and only about one of this seller's.
  const product = role === 'customer' ? await productOfSeller(productId, doc.seller) : null;

  let message: MessageDoc;
  try {
    message = (
      await Message.create({ conversation: doc._id, sender: me, receiver: receiverId, content, type: 'text', ...(product && { product }), ...(clientId && { clientId }) })
    ).toObject() as unknown as MessageDoc;
  } catch (err) {
    // The same message twice at the same moment: the other one was saved.
    if ((err as { code?: number }).code === 11000 && clientId) return sendMessage(userId, id, { content, clientId, productId });
    throw err;
  }

  const other = otherSide(role);
  const updated = (await Conversation.findByIdAndUpdate(
    doc._id,
    {
      $set: {
        lastMessage: message._id,
        lastMessageAt: message.createdAt,
        lastMessagePreview: preview(content),
        lastSender: me,
        ...(product && { product }),
      },
      $inc: { [`unreadCounts.${other}`]: 1 },
    },
    { returnDocument: 'after' },
  ).lean()) as unknown as ConversationDoc;

  const [view] = await messageViews([message], userId);
  const forSender = await conversationView(updated, userId);
  pushToUser(userId, CHAT_EVENTS.messageSent, { message: view, conversation: forSender });
  void tellReceiver(updated, message, view, role);
  return { message: view, conversation: forSender, repeated: false };
};

/** message:new to each tab of the receiver. The first app that acknowledges it makes it "delivered". */
const tellReceiver = async (conversation: ConversationDoc, message: MessageDoc, view: BeforeJson<ChatMessage>, senderRole: ChatRole) => {
  const receiverId = String(message.receiver);
  try {
    const forReceiver = await conversationView(conversation, receiverId);
    const payload = { message: { ...view, clientId: null }, conversation: forReceiver };
    pushToUser(receiverId, CHAT_EVENTS.unreadCount, await unreadCount(receiverId));

    const io = realtimeServer();
    if (io) {
      const tabs = await io.in(userRoom(receiverId)).fetchSockets();
      let delivered = false;
      for (const tab of tabs) {
        tab.timeout(15_000).emit(CHAT_EVENTS.messageNew, payload, (err: Error | null, received?: unknown) => {
          if (err || delivered || received === false) return;
          delivered = true;
          void markDelivered(receiverId, [message._id], new Date());
        });
      }
    }

    // The first message they haven't read, and they aren't looking at the conversation: the bell says so.
    const unread = conversation.unreadCounts[otherSide(senderRole)];
    if (unread === 1 && !isViewing(receiverId, String(conversation._id))) {
      const home = senderRole === 'customer' ? '/seller/messages' : '/account/messages';
      await tell(
        receiverId,
        `chat:${conversation._id}:${message._id}`,
        messageNotice({ from: forReceiver.with.name, text: message.content, link: `${home}/${conversation._id}`, toSeller: senderRole === 'customer' }),
      );
    }
  } catch (err) {
    console.error('[chat] receiver not told:', (err as Error).message);
  }
};

// ---------- Delivered and read ----------

/** Groups message ids by who sent them in which conversation, to tell each sender about theirs. */
const tellSenders = (docs: Pick<MessageDoc, '_id' | 'conversation' | 'sender'>[], event: string, status: MessageStatusEvent['status'], at: Date) => {
  const groups = new Map<string, { sender: string; conversationId: string; messageIds: string[] }>();
  for (const m of docs) {
    const key = `${m.sender}:${m.conversation}`;
    const group = groups.get(key) ?? { sender: String(m.sender), conversationId: String(m.conversation), messageIds: [] };
    group.messageIds.push(String(m._id));
    groups.set(key, group);
  }
  for (const { sender, conversationId, messageIds } of groups.values()) {
    pushToUser(sender, event, { conversationId, messageIds, status, at } satisfies BeforeJson<MessageStatusEvent>);
  }
};

/** Messages to `receiverId` reached one of their apps. Only "sent" ones change; their senders are told. */
export const markDelivered = async (receiverId: string, ids: Id[], at = new Date()) => {
  if (!ids.length) return 0;
  const filter = { _id: { $in: ids }, receiver: oid(receiverId), status: 'sent' as const };
  const docs = (await Message.find(filter).select('_id conversation sender').lean()) as unknown as MessageDoc[];
  if (!docs.length) return 0;
  await Message.updateMany({ ...filter, _id: { $in: docs.map((d) => d._id) } }, { $set: { status: 'delivered', deliveredAt: at } });
  tellSenders(docs, CHAT_EVENTS.messageDelivered, 'delivered', at);
  return docs.length;
};

/** Everything that waited for this account while it was away (its app now has the list). */
export const deliverPending = async (userId: string) => {
  const ids = (await Message.find({ receiver: oid(userId), status: 'sent' }).select('_id').limit(500).lean()).map((m) => m._id as Id);
  return markDelivered(userId, ids);
};

/** The receiver opened the conversation: everything in it for them is read. */
export const markConversationRead = async (userId: string, id: string) => {
  const { doc, role } = await conversationOf(userId, id);
  const filter = { conversation: doc._id, receiver: oid(userId), status: { $ne: 'read' as const }, type: { $ne: 'system' as const } };
  const docs = (await Message.find(filter).select('_id conversation sender').lean()) as unknown as MessageDoc[];
  const at = new Date();
  if (docs.length) {
    const read = { _id: { $in: docs.map((d) => d._id) } };
    await Message.updateMany({ ...read, deliveredAt: null }, { $set: { deliveredAt: at } });
    await Message.updateMany(read, { $set: { status: 'read', readAt: at } });
    tellSenders(docs, CHAT_EVENTS.messageRead, 'read', at);
  }
  let updated = doc;
  if (docs.length || doc.unreadCounts[role] !== 0) {
    updated = (await Conversation.findByIdAndUpdate(doc._id, { $set: { [`unreadCounts.${role}`]: 0 } }, { returnDocument: 'after' }).lean()) as unknown as ConversationDoc;
  }
  const unread = await unreadCount(userId);
  if (docs.length || doc.unreadCounts[role] !== 0) {
    // The account's other tabs, and the sender's list (their last message is read now).
    pushToUser(userId, CHAT_EVENTS.unreadCount, unread);
    pushToUser(userId, CHAT_EVENTS.conversationUpdated, { conversation: await conversationView(updated, userId) });
    const otherId = String(role === 'customer' ? doc.seller : doc.customer);
    pushToUser(otherId, CHAT_EVENTS.conversationUpdated, { conversation: await conversationView(updated, otherId) });
    await readNotificationsAbout(userId, `chat:${doc._id}:`);
  }
  return { read: docs.length, unread };
};

export const unreadCount = async (userId: string): Promise<ChatUnreadCount> => {
  const me = oid(userId);
  const [row] = (await Conversation.aggregate([
    { $match: { participants: me } },
    { $project: { n: { $cond: [{ $eq: ['$customer', me] }, '$unreadCounts.customer', '$unreadCounts.seller'] } } },
    { $match: { n: { $gt: 0 } } },
    { $group: { _id: null, messages: { $sum: '$n' }, conversations: { $sum: 1 } } },
  ])) as { messages: number; conversations: number }[];
  return { messages: row?.messages ?? 0, conversations: row?.conversations ?? 0 };
};

// ---------- Closing ----------

/** Either side can close it. Nobody can write in it then, until the customer opens it again from a shop. */
export const closeConversation = async (userId: string, id: string) => {
  const { doc } = await conversationOf(userId, id);
  if (doc.status === 'closed') return detailView(doc, userId);
  const closed = (await Conversation.findOneAndUpdate(
    { _id: doc._id, status: 'active' },
    { $set: { status: 'closed', closedAt: new Date(), closedBy: oid(userId) } },
    { returnDocument: 'after' },
  ).lean()) as ConversationDoc | null;
  if (!closed) return detailView((await Conversation.findById(doc._id).lean()) as unknown as ConversationDoc, userId);
  const closer = (await User.findById(userId).select(PERSON_FIELDS).lean()) as PersonDoc | null;
  const name = personView(closer ?? undefined, roleIn(closed, userId) as ChatRole, oid(userId)).name;
  await systemMessage(closed, oid(userId), `${name} closed the conversation.`);
  for (const participant of [closed.customer, closed.seller]) {
    pushToUser(String(participant), CHAT_EVENTS.conversationUpdated, { conversation: await conversationView(closed, String(participant)) });
  }
  return detailView(closed, userId);
};

// ---------- Presence ----------

/** The accounts `userId` chats with: they see when it comes and goes. */
export const contactsOf = async (userId: string) => {
  const me = oid(userId);
  const docs = (await Conversation.find({ participants: me }).select('customer seller').sort({ lastMessageAt: -1 }).limit(1000).lean()) as unknown as ConversationDoc[];
  return [...new Set(docs.map((c) => String(String(c.customer) === userId ? c.seller : c.customer)))];
};

export const tellPresence = async (userId: string, online: boolean) => {
  let lastSeenAt: Date | null = null;
  if (!online) {
    lastSeenAt = new Date();
    await User.updateOne({ _id: oid(userId) }, { $set: { lastSeenAt } });
  }
  const event = online ? CHAT_EVENTS.online : CHAT_EVENTS.offline;
  for (const contact of await contactsOf(userId)) pushToUser(contact, event, { userId, online, lastSeenAt });
};

/** Only someone it chats with may see that another account is typing. */
export const otherParticipant = async (userId: string, id: string) => {
  const { doc, role } = await conversationOf(userId, id);
  return { otherId: String(role === 'customer' ? doc.seller : doc.customer), status: doc.status };
};

