// /api/v1/chat and the chat events on the live connection (docs/CHAT.md).
//
// A conversation is between one customer and one seller, never more: the same two always talk in the same
// conversation, whichever product it started from. Who is asking always comes from the access token.
import type { ApiOk, IsoDate, PageOptions, PaginatedResponse } from './common.ts';

export type ConversationStatus = 'active' | 'closed';
export type MessageType = 'text' | 'image' | 'system';
/** sent: saved on the server. delivered: an app of the receiver has it. read: the receiver opened it. */
export type MessageStatus = 'sent' | 'delivered' | 'read';
/** Which side of the conversation the signed-in account is on. */
export type ChatRole = 'customer' | 'seller';

/** The product a message or a conversation is about, as it is now. null when it was deleted since. */
export interface ChatProduct {
  id: string;
  title: string;
  /** '' without a photo. */
  image: string;
  price: number;
  /** false: no longer for sale. */
  available: boolean;
}

/** The other person in a conversation. */
export interface ChatPerson {
  id: string;
  /** The customer's name, or the seller's shop name. */
  name: string;
  /** Photo URL, '' for none. */
  avatar: string;
  role: ChatRole;
  /** The shop's address, for a seller: /store/<slug>. */
  storeSlug: string | null;
  /** Has the site open right now, in any tab. */
  online: boolean;
  /** When they last closed the site; null when unknown or online. */
  lastSeenAt: IsoDate | null;
}

export interface ChatAttachment {
  url: string;
  name: string;
  /** e.g. image/jpeg */
  type: string;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  receiverId: string;
  content: string;
  type: MessageType;
  attachments: ChatAttachment[];
  /** The product the customer asked about with this message. */
  product: ChatProduct | null;
  status: MessageStatus;
  deliveredAt: IsoDate | null;
  readAt: IsoDate | null;
  /** The id the sending app gave it, to match it with what it shows while sending. null for others. */
  clientId: string | null;
  createdAt: IsoDate;
}

export interface ConversationLastMessage {
  preview: string;
  at: IsoDate;
  /** The signed-in account wrote it. */
  mine: boolean;
  status: MessageStatus;
  type: MessageType;
}

/** A conversation as the signed-in account sees it. */
export interface Conversation {
  id: string;
  status: ConversationStatus;
  /** The signed-in account's side. */
  role: ChatRole;
  with: ChatPerson;
  /** The product it was last about. */
  product: ChatProduct | null;
  lastMessage: ConversationLastMessage | null;
  /** Messages the signed-in account hasn't read. */
  unread: number;
  closedAt: IsoDate | null;
  createdAt: IsoDate;
}

/** What a seller sees about the customer beside the conversation. */
export interface ChatCustomerInfo {
  memberSince: IsoDate;
  /** Their orders with something from this seller. */
  ordersWithShop: number;
}

export interface ConversationDetail extends Conversation {
  /** For a seller only; null for the customer. */
  customer: ChatCustomerInfo | null;
}

// ---------- Requests and responses ----------

export type ConversationFilter = 'all' | 'unread';

/** GET /api/v1/chat/conversations?search=&filter=&page=&limit= */
export interface ConversationQuery extends PageOptions {
  /** A shop name (customers) or a customer name (sellers). */
  search?: string;
  filter?: ConversationFilter;
}
export type ConversationListResponse = PaginatedResponse<'conversations', Conversation>;

/**
 * POST /api/v1/chat/conversations   Customers only. Opens the conversation with a seller, made the first time.
 * Give the seller by one of: `store` (the store's address, from a store page), `productId` (its seller, from a
 * product page) or `sellerId`. With `productId` and another, the product must be that seller's.
 */
export interface StartConversationBody {
  sellerId?: string;
  store?: string;
  /** The product it is about. */
  productId?: string;
}
export type ConversationResponse = ApiOk<{ conversation: ConversationDetail }>;
/** created: false when it was there already. */
export type StartConversationResponse = ApiOk<{ conversation: ConversationDetail; created: boolean }>;

/** GET /api/v1/chat/conversations/:id/messages?before=&limit=   The newest first page, then older ones. */
export interface MessageQuery {
  /** A message id: only messages older than it. */
  before?: string;
  limit?: number;
}
/** messages: oldest first. hasMore: there are older ones. */
export type MessageListResponse = ApiOk<{ messages: ChatMessage[]; hasMore: boolean }>;

/** POST /api/v1/chat/conversations/:id/messages, and message:send on the live connection. */
export interface SendMessageBody {
  /** 1 to 2000 characters. Line breaks are kept. */
  content: string;
  /** Any text of up to 64 letters, digits, - and _. Sending again with the same one doesn't send twice. */
  clientId?: string;
  /** The product the message is about. It must be the seller's. */
  productId?: string;
}
export type SendMessageResponse = ApiOk<{ message: ChatMessage; conversation: Conversation }>;

/** PATCH /api/v1/chat/conversations/:id/read */
/** read: how many were marked read now. */
export type ReadConversationResponse = ApiOk<{ read: number; unread: ChatUnreadCount }>;

/** GET /api/v1/chat/unread-count */
export interface ChatUnreadCount {
  /** Unread messages, in all conversations. */
  messages: number;
  /** Conversations with an unread message. */
  conversations: number;
}
export type ChatUnreadCountResponse = ApiOk<{ unread: ChatUnreadCount }>;

// ---------- The live connection (Socket.IO) ----------
// The client sends an event with a callback; the server always answers it with a ChatAck.

export type ChatAck<T = object> = ({ ok: true } & T) | { ok: false; code: string; message: string };

export interface ChatRoomEvent {
  conversationId: string;
}
export interface SendMessageEvent extends SendMessageBody {
  conversationId: string;
}

/** Events the browser sends. */
export interface ChatClientEvents {
  /** Opens the conversation on this tab: only a participant can. Messages arriving there are then read. */
  'chat:join': (event: ChatRoomEvent, ack: (result: ChatAck<{ conversation: ConversationDetail }>) => void) => void;
  'chat:leave': (event: ChatRoomEvent, ack?: (result: ChatAck) => void) => void;
  'message:send': (event: SendMessageEvent, ack: (result: ChatAck<{ message: ChatMessage }>) => void) => void;
  'message:read': (event: ChatRoomEvent, ack?: (result: ChatAck<{ read: number }>) => void) => void;
  'typing:start': (event: ChatRoomEvent) => void;
  'typing:stop': (event: ChatRoomEvent) => void;
}

export interface MessageNewEvent {
  message: ChatMessage;
  conversation: Conversation;
}
export interface MessageStatusEvent {
  conversationId: string;
  messageIds: string[];
  status: MessageStatus;
  at: IsoDate;
}
export interface TypingEvent {
  conversationId: string;
  userId: string;
  typing: boolean;
}
export interface PresenceEvent {
  userId: string;
  online: boolean;
  lastSeenAt: IsoDate | null;
}
export interface ConversationUpdatedEvent {
  conversation: Conversation;
}

/** Events the server sends. The server answers each message:new with an acknowledgement: that is "delivered". */
export interface ChatServerEvents {
  /** A message for this account. Answer the callback to say the app got it. */
  'message:new': (event: MessageNewEvent, ack: (received: boolean) => void) => void;
  /** This account sent a message, maybe from another tab; or a line nobody wrote (type system), for both sides. */
  'message:sent': (event: MessageNewEvent) => void;
  'message:delivered': (event: MessageStatusEvent) => void;
  'message:read': (event: MessageStatusEvent) => void;
  'typing:update': (event: TypingEvent) => void;
  'user:online': (event: PresenceEvent) => void;
  'user:offline': (event: PresenceEvent) => void;
  'conversation:updated': (event: ConversationUpdatedEvent) => void;
  /** Unread messages now. Answer the callback (on connecting) to say the app is there: what waited is delivered. */
  'unread:count': (event: ChatUnreadCount, ack?: () => void) => void;
}
