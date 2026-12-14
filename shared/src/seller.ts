// The Seller Center (/api/seller) and the admin's seller review (/api/admin/sellers).
import type { ApiOk, FilterOptions, IsoDate, PageOptions, PaginatedResponse } from './common.ts';
import type { OrderCounts, OrderStatus, PaymentStatus } from './order.ts';
import type { SellerProduct } from './product.ts';
import type { StoreStats } from './store.ts';
import type { BusinessType, SellerInfo, SellerStatus } from './user.ts';

export type StockFilter = 'all' | 'in_stock' | 'low_stock' | 'out_of_stock' | 'hidden';

export interface SellerOrderItem {
  productId: string;
  title: string;
  image: string;
  price: number;
  quantity: number;
}

/** An order as a seller sees it: only their own lines, no customer contact details. */
export interface SellerOrder {
  id: string;
  orderNumber: string;
  createdAt: IsoDate;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  customerName: string;
  city: string;
  items: SellerOrderItem[];
  subtotal: number;
}

export interface SellerOverview {
  seller: SellerInfo;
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

/** Query of GET /seller/orders */
export type SellerOrderQuery = Omit<FilterOptions<OrderStatus | 'all'>, 'search'>;

/** GET /seller/orders */
export type SellerOrderListResponse = PaginatedResponse<'orders', SellerOrder> & { counts: OrderCounts };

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
