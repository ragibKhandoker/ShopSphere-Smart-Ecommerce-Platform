// The shopping assistant (docs/AI_TOOL_BASED_ANSWERS.md): answers from the product catalogue, the Help Center and,
// for a signed-in customer, their own orders, through tools the backend runs. Nothing here can change an order.
import type { ApiOk, IsoDate } from './common.ts';
import type { FulfillmentStatus, OrderStatus } from './order.ts';

/** The language a message is written in. Banglish: Bangla in Latin letters ("order ta kothay?"). */
export type AssistantLanguage = 'en' | 'bn' | 'banglish';

/** Every tool the assistant can use. */
export type AssistantToolName =
  | 'search_products'
  | 'get_product_details'
  | 'compare_products'
  | 'get_product_reviews'
  | 'get_related_products'
  | 'search_help_articles'
  | 'get_help_article'
  | 'get_policy_information'
  | 'get_my_orders'
  | 'get_my_order_details'
  | 'get_my_order_tracking'
  | 'get_my_order_cancellation_eligibility'
  | 'get_my_order_return_eligibility';

// ---------- What answers show besides their text ----------

export interface AssistantProductCard {
  id: string;
  slug: string;
  title: string;
  brand: string;
  category: string;
  image: string;
  price: number;
  /** The regular price, when it is on sale. */
  oldPrice: number | null;
  discount: number;
  rating: number;
  reviews: number;
  stockStatus: 'in_stock' | 'low_stock' | 'out_of_stock';
  availability: 'available' | 'coming_soon' | 'discontinued';
}

export interface AssistantOrderSummary {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  placedAt: IsoDate;
  total: number;
  itemCount: number;
  /** Up to three product names. */
  items: string[];
}

export interface AssistantPackageStep {
  status: FulfillmentStatus;
  at: IsoDate;
}

export interface AssistantPackage {
  shopName: string;
  status: FulfillmentStatus;
  steps: AssistantPackageStep[];
  shipment: { courier?: string; trackingNumber?: string; trackingUrl?: string; estimatedDelivery?: string } | null;
}

export interface AssistantEligibilityPackage {
  shopName: string;
  status: FulfillmentStatus;
  /** cancel/return: the customer can do it themselves; request: they can ask the seller; none: not possible. */
  option: 'cancel' | 'request' | 'return' | 'none';
  reason: string;
  /** Returns: the last day a return can be asked for. */
  until: IsoDate | null;
}

export type AssistantAttachment =
  | { type: 'products'; title: string; products: AssistantProductCard[]; total: number }
  | { type: 'comparison'; products: AssistantProductCard[]; rows: { label: string; values: string[] }[] }
  | {
      type: 'reviews';
      product: { id: string; title: string };
      rating: number;
      count: number;
      reviews: { rating: number; comment: string; name: string; date: IsoDate }[];
    }
  | { type: 'help_articles'; articles: { title: string; slug: string; excerpt: string }[] }
  | { type: 'policy'; topic: string; title: string; facts: { label: string; value: string }[]; link: string | null }
  | { type: 'orders'; orders: AssistantOrderSummary[]; total: number }
  | { type: 'order'; order: AssistantOrderSummary & { packages: AssistantPackage[]; paymentMethod: string; paymentStatus: string } }
  | { type: 'tracking'; orderId: string; orderNumber: string; status: OrderStatus; packages: AssistantPackage[] }
  | { type: 'eligibility'; kind: 'cancel' | 'return'; orderId: string; orderNumber: string; eligible: boolean; packages: AssistantEligibilityPackage[] };

export type AssistantAttachmentType = AssistantAttachment['type'];

// ---------- Conversations ----------

export interface AssistantChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  language: AssistantLanguage;
  attachments: AssistantAttachment[];
  /** The tools used for this answer. */
  toolsUsed: AssistantToolName[];
  createdAt: IsoDate;
}

export interface AssistantConversationSummary {
  id: string;
  title: string;
  lastMessageAt: IsoDate;
  messageCount: number;
}

/** POST /api/v1/assistant/messages. Without conversationId a new conversation starts. */
export interface AssistantMessageRequest {
  message: string;
  conversationId?: string;
  /** Guests: the token their conversation was started with. */
  guestToken?: string;
}

export type AssistantMessageResponse = ApiOk<{
  conversationId: string;
  /** Guests, on a new conversation: keep it to continue the conversation. Sent once. */
  guestToken?: string;
  userMessage: AssistantChatMessage;
  message: AssistantChatMessage;
}>;

/** GET /api/v1/assistant/conversations?page=&limit= (signed in) */
export type AssistantConversationListResponse = ApiOk<{ conversations: AssistantConversationSummary[]; total: number; page: number; pages: number }>;

/** GET /api/v1/assistant/conversations/:id?before=&limit=&guestToken= : newest page first, `hasMore` for older ones. */
export type AssistantConversationResponse = ApiOk<{ conversation: AssistantConversationSummary; messages: AssistantChatMessage[]; hasMore: boolean }>;

/** GET /api/v1/assistant/status */
export type AssistantStatusResponse = ApiOk<{
  enabled: boolean;
  /** Days a conversation is kept after its last message. */
  retentionDays: number;
  maxMessageLength: number;
  suggestions: string[];
}>;

// ---------- Analytics (admin) ----------

export interface AssistantToolStats {
  tool: AssistantToolName;
  calls: number;
  succeeded: number;
  failed: number;
  /** Order tools asked for by a guest. */
  denied: number;
  avgDurationMs: number;
}

/** GET /api/v1/admin/assistant/analytics?days=30 */
export type AssistantAnalyticsResponse = ApiOk<{
  days: number;
  totals: {
    requests: number;
    answered: number;
    failed: number;
    refused: number;
    toolCalls: number;
    avgDurationMs: number;
    inputTokens: number;
    outputTokens: number;
    /** Answers a fallback model gave after the main model declined. */
    fallbacks: number;
    conversations: number;
  };
  tools: AssistantToolStats[];
  daily: { day: string; requests: number; toolCalls: number; failed: number }[];
  errors: { code: string; count: number }[];
  languages: { language: AssistantLanguage; count: number }[];
}>;
