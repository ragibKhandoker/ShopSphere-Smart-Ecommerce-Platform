// The Seller Center (/api/v1/seller) and the admin's seller review (/api/v1/admin/sellers).
import type { DeliveryFailureReason } from './codRisk.ts';
import type { ApiOk, FilterOptions, IsoDate, PageOptions, PaginatedResponse } from './common.ts';
import type { CancelRequest, Cancellation, RefundStatus } from './cancellation.ts';
import type { SellerReturn } from './returns.ts';
import type { FulfillmentStatus, PaymentMethod, PaymentStatus, Shipment } from './order.ts';
import type { SellerProduct } from './product.ts';
import type { StoreStats } from './store.ts';
import type { BusinessType, SellerInfo, SellerStatus } from './user.ts';

export type StockFilter = 'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'hidden';

export interface SellerOrderItem {
  productId: string;
  title: string;
  image: string;
  price: number;
  /** How many were ordered. */
  quantity: number;
  /** How many of those were cancelled; all of them when the order is. */
  cancelledQuantity: number;
  /** How many came back in completed returns. */
  returnedQuantity: number;
}

/** A cancellation as a seller sees it: only their own items. What the customer gets back is ShopSphere's affair. */
export interface SellerCancellation extends Omit<Cancellation, 'type' | 'refund' | 'orderStatus'> {
  /** null: nothing was paid for it. */
  refundStatus: RefundStatus | null;
}

/** An order as a seller sees it: only their own lines and status. */
export interface SellerOrder {
  id: string;
  orderNumber: string;
  createdAt: IsoDate;
  /** Of this seller's part of the order. */
  status: FulfillmentStatus;
  statusAt: IsoDate;
  /** What this seller may change the status to now. */
  nextStatuses: SellerSettableStatus[];
  canCancel: boolean;
  /** The customer asks to cancel it and waits for an answer. Until then it can't move on. */
  cancelRequested: boolean;
  /** A cash on delivery check is still open (docs/COD_RISK.md): don't prepare it yet. Until then it can't move on. */
  codHold: boolean;
  paymentMethod: PaymentMethod;
  /** Set by ShopSphere, never by a seller. */
  paymentStatus: PaymentStatus;
  customerName: string;
  customerAvatar: string;
  /** null once their part is finished, like the street and phone number, or when the account was deleted. */
  customerEmail: string | null;
  city: string;
  /** The customer left a note; it is in the details. */
  hasNote: boolean;
  items: SellerOrderItem[];
  /** This seller's lines together, at the price they were sold for, without what was cancelled one by one. */
  subtotal: number;
}

/** Cancelling needs a reason, so it has its own endpoint. */
export type SellerSettableStatus = Exclude<FulfillmentStatus, 'pending' | 'cancelled' | 'returned'>;

export interface SellerOrderEvent {
  /** null for the first one. */
  from: FulfillmentStatus | null;
  status: FulfillmentStatus;
  at: IsoDate;
  /** 'admin': ShopSphere. */
  by: 'customer' | 'seller' | 'admin';
  /** Only the seller and ShopSphere see it. */
  note: string;
}

export interface SellerOrderDetails extends SellerOrder {
  /** As the customer wrote it. null: none. */
  customerNote: string | null;
  items: (SellerOrderItem & { sku: string })[];
  /** Street, postal code and phone are only there while the parcel still has to be delivered. */
  deliverTo: {
    fullName: string;
    city: string;
    state: string;
    country: string;
    street?: string;
    postalCode?: string;
    phone?: string;
  };
  paidAt: IsoDate | null;
  shipment: Shipment | null;
  cancellation: { reason: string; by: SellerOrderEvent['by']; at: IsoDate } | null;
  /** Everything that was cancelled, oldest first. */
  cancellations: SellerCancellation[];
  cancelRequest: CancelRequest | null;
  /** Returns of this seller's package, oldest first (docs/RETURNS.md). */
  returns: SellerReturn[];
  /** Oldest first. */
  history: SellerOrderEvent[];
}

/** A status without orders is left out. */
export type SellerOrderCounts = Partial<Record<FulfillmentStatus, number>>;

/** Counted from this seller's lines of every order, at the moment of asking. */
export interface SellerOrderStats {
  totalOrders: number;
  byStatus: SellerOrderCounts;
  /** Units. This and the amounts below leave out cancelled and returned ones. */
  itemsSold: number;
  /** What was ordered, paid for or not. */
  orderValue: number;
  averageOrderValue: number;
  /** The part of orderValue that customers have paid to ShopSphere. Not a payout. */
  paymentsReceived: number;
  paymentsDue: number;
}

export interface SellerOverview {
  /** null: the shop isn't set up yet. */
  seller: SellerInfo | null;
  stats: {
    products: number;
    liveProducts: number;
    outOfStock: number;
    lowStock: number;
    orders: number;
    pendingOrders: number;
    unitsSold: number;
    revenue: number;
  };
  recentOrders: SellerOrder[];
  lowStock: { id: string; title: string; image: string; stock: number; price: number }[];
}

/** GET /seller/overview */
export type SellerOverviewResponse = ApiOk<SellerOverview>;

/** PUT /seller/shop */
export interface UpdateShopRequest {
  shopName: string;
  businessType: BusinessType;
  description: string;
  /** The last part of /store/<slug>. These are unchanged when left out; '' clears the ones after it. */
  slug?: string;
  category?: string;
  location?: string;
  contactEmail?: string;
  contactPhone?: string;
}

/** PUT and DELETE /seller/shop/photos/:photo */
export type ShopPhoto = 'logo' | 'banner';

/** GET /seller/shop/stats */
export type ShopStatsResponse = ApiOk<{
  stats: StoreStats & { viewsToday: number; views30Days: number; newFollowers30Days: number };
}>;

/** PUT /seller/shop, the shop's photos, and PATCH /admin/sellers/:id/status */
export type SellerInfoResponse = ApiOk<{ message: string; seller: SellerInfo }>;

/** Query of GET /seller/products */
export interface SellerProductQuery extends PageOptions {
  search?: string;
  stock?: StockFilter;
}

/** GET /seller/products */
export type SellerProductListResponse = PaginatedResponse<'products', SellerProduct>;

/** GET /seller/products/:id */
export type SellerProductResponse = ApiOk<{ product: SellerProduct }>;

/** 'unpaid': no money received. 'pending': the same, but still expected (not cancelled). */
export type SellerPaymentFilter = 'all' | 'paid' | 'unpaid' | 'pending' | 'failed' | 'refunded';
export type SellerOrderRange = 'all' | 'today' | '7d' | '30d' | 'custom';
export type SellerOrderSort = 'newest' | 'oldest' | 'value_high' | 'value_low';

/** Query of GET /seller/orders */
export interface SellerOrderQuery extends FilterOptions<FulfillmentStatus | 'all'> {
  payment?: SellerPaymentFilter;
  range?: SellerOrderRange;
  /** With range=custom: days in Bangladesh, YYYY-MM-DD. One of them may be left out. */
  from?: string;
  to?: string;
  sort?: SellerOrderSort;
}

/** GET /seller/orders. `counts` is about all orders of the seller, whatever the filters. */
export type SellerOrderListResponse = PaginatedResponse<'orders', SellerOrder> & { counts: SellerOrderCounts };

/** A note that a customer left with an order, with this seller's part of that order. */
export interface SellerOrderNote extends Pick<SellerOrder, 'id' | 'orderNumber' | 'createdAt' | 'status' | 'customerName' | 'customerAvatar' | 'items'> {
  /** As the customer wrote it: plain text with line breaks. */
  note: string;
}

/** 'open': the seller or the courier still has something to do for the order. */
export type SellerNoteFilter = 'all' | 'open';

/** Query of GET /seller/order-notes */
export type SellerOrderNoteQuery = FilterOptions<SellerNoteFilter>;

/** GET /seller/order-notes. Newest first. `counts` is about all notes, whatever the search. */
export type SellerOrderNoteListResponse = PaginatedResponse<'notes', SellerOrderNote> & { counts: Record<SellerNoteFilter, number> };

/** GET /seller/orders/stats */
export type SellerOrderStatsResponse = ApiOk<{ stats: SellerOrderStats }>;

/** GET /seller/orders/:id */
export type SellerOrderResponse = ApiOk<{ order: SellerOrderDetails }>;

/** GET /seller/orders/:id/history */
export type SellerOrderHistoryResponse = ApiOk<{ history: SellerOrderEvent[] }>;

/** PATCH /seller/orders/:id/status */
export interface UpdateSellerOrderRequest {
  status: SellerSettableStatus;
  /** Needed with 'delivery_failed': what went wrong. */
  note?: string;
  /** With 'delivery_failed': the cause (docs/COD_RISK.md). */
  failureReason?: DeliveryFailureReason;
  /** Read when the order is marked as shipped. */
  shipment?: Shipment;
}

/** PATCH /seller/orders/:id/status, POST /seller/orders/:id/cancel and POST /seller/orders/:id/cancellation-request */
export type SaveSellerOrderResponse = ApiOk<{ message: string; order: SellerOrderDetails }>;

// ---------- Admin review ----------

/** A seller account in the admin review list. */
export interface SellerApplication {
  id: string;
  name: string;
  email: string;
  phone: string;
  avatar: string;
  createdAt: IsoDate;
  products: number;
  seller: SellerInfo;
  /** The shop's own commission in %, or null when the platform's rate applies (docs/SELLER_ANALYTICS.md). */
  commissionRate: number | null;
}

export type SellerCounts = Record<SellerStatus, number>;

/** Query of GET /admin/sellers */
export type SellerApplicationQuery = FilterOptions<SellerStatus>;

/** GET /admin/sellers */
export type SellerApplicationListResponse = PaginatedResponse<'sellers', SellerApplication> & { counts: SellerCounts };

/** PATCH /admin/sellers/:id/status */
export interface ReviewSellerRequest {
  status: 'approved' | 'rejected';
  /** Required for a rejection: the seller sees it. */
  reason?: string;
}
